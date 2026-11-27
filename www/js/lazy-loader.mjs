/**
 * lazy-loader.mjs — Carregamento sob demanda de bibliotecas pesadas
 *
 * Reduz bundle inicial em ~200 KB (Leaflet) + ~50 KB (PDF.js)
 * Carrega apenas quando a funcionalidade é realmente usada.
 */

// Estado de carregamento
const loadingPromises = new Map();
const loadedLibs = new Set();

/**
 * Carrega um script dinamicamente com cache
 * @param {string} src - URL do script
 * @param {string} globalVar - Variável global que o script expõe
 * @returns {Promise<any>} - Resolve com a variável global ou o módulo
 */
export async function loadScript(src, globalVar) {
  if (loadedLibs.has(src)) {
    return window[globalVar];
  }

  if (loadingPromises.has(src)) {
    return loadingPromises.get(src);
  }

  const promise = new Promise((resolve, reject) => {
    // Verificar se já existe no DOM
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing && window[globalVar]) {
      loadedLibs.add(src);
      resolve(window[globalVar]);
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = true;

    script.onload = () => {
      loadedLibs.add(src);
      loadingPromises.delete(src);
      resolve(window[globalVar]);
    };

    script.onerror = (err) => {
      loadingPromises.delete(src);
      reject(new Error(`Falha ao carregar ${src}: ${err.message}`));
    };

    document.head.appendChild(script);
  });

  loadingPromises.set(src, promise);
  return promise;
}

/**
 * Carrega CSS dinamicamente
 * @param {string} href - URL do CSS
 */
export async function loadStyle(href) {
  if (document.querySelector(`link[href="${href}"]`)) return;

  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = resolve;
    link.onerror = (err) => reject(new Error(`Falha ao carregar CSS ${href}: ${err.message}`));
    document.head.appendChild(link);
  });
}

/**
 * Lazy-load Leaflet (~200 KB)
 * Usado por: Entregas (mapa embutido + fullscreen)
 */
export async function loadLeaflet() {
  const L = await loadScript('lib/leaflet/leaflet.js', 'L');
  await loadStyle('lib/leaflet/leaflet.css');
  return L;
}

/**
 * Lazy-load PDF.js (~50 KB)
 * Usado por: Relatórios (exportação PDF)
 */
export async function loadPdfLib() {
  return loadScript('js/pdf.js', 'Pdf');
}

/**
 * Verifica se uma biblioteca já está carregada
 */
export function isLoaded(src) {
  return loadedLibs.has(src);
}

/**
 * Pré-carrega bibliotecas em background (após idle)
 * Opcional: melhora UX se usuário provavelmente vai usar a feature
 */
export function preloadLibs() {
  if ('requestIdleCallback' in window) {
    requestIdleCallback(() => {
      loadScript('lib/leaflet/leaflet.js', 'L').catch(() => {});
      loadScript('js/pdf.js', 'Pdf').catch(() => {});
    });
  } else {
    setTimeout(() => {
      loadScript('lib/leaflet/leaflet.js', 'L').catch(() => {});
      loadScript('js/pdf.js', 'Pdf').catch(() => {});
    }, 5000);
  }
}

export default { loadScript, loadStyle, loadLeaflet, loadPdfLib, preloadLibs, isLoaded };
