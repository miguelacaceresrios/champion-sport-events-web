class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, handler) {
    const paramNames = [];
    const regexPath = pattern
      .split('/')
      .filter(Boolean)
      .map((segment) => {
        if (segment.startsWith(':')) {
          paramNames.push(segment.slice(1));
          return '([^/]+)';
        }
        return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/');
    const regex = new RegExp(`^/${regexPath}/?$`);
    this.routes.push({ method, regex, paramNames, handler });
  }

  get(pattern, handler) { this.add('GET', pattern, handler); }
  post(pattern, handler) { this.add('POST', pattern, handler); }
  put(pattern, handler) { this.add('PUT', pattern, handler); }
  delete(pattern, handler) { this.add('DELETE', pattern, handler); }

  match(method, pathname) {
    for (const route of this.routes) {
      if (route.method !== method) continue;
      const result = route.regex.exec(pathname);
      if (!result) continue;
      // La ruta ya llega decodificada (server/index.js). Decodificarla otra vez
      // convertia "%2531" en "1": un filtro que mirara la ruta cruda se podia
      // saltar con doble codificacion.
      const params = {};
      route.paramNames.forEach((name, i) => {
        params[name] = result[i + 1];
      });
      return { handler: route.handler, params };
    }
    return null;
  }
}

module.exports = Router;
