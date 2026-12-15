//! <is-land>
const win = window;
const doc = win.document;
const nav = win.navigator;

function resolvers() {
  // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/withResolvers
  let resolve, reject;
  let promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

class Island extends HTMLElement {
  static attributePrefix = "on:";

  static attr = {
    template: "data-island",
    ready: "ready",
    defer: "defer-hydration",
    type: "type",
    import: "import",
    importMount: "import-mount",
  };

  static _tagNames = new Set();
  static _once = new Map();

  static ctm() {
    // Browser Support:
    // customElements Chrome 54 Firefox 63 Safari 10.1
    // once Chrome 55 Firefox 50 Safari 10
    // globalThis Chrome 71 Firefox 65 Safari 12.1
    // (extended browser support on top of ESM and Custom Elements)
    return typeof globalThis !== "undefined";
  }

  static define(registry = win.customElements) {
    let tagName = "is-land";
    if(this.ctm() && !registry.get(tagName)) {
      // Support: customElements Chrome 54 Firefox 63 Safari 10.1
      registry.define(tagName, this);
    }
  }

  static _initTypes = {
    default: async(target) => {
      let url = target.getAttribute(Island.attr.import);
      let mod = await import(/* @vite-ignore */ url);
      if(target.hasAttribute(Island.attr.importMount)) {
        if(typeof mod.default !== "function") {
          throw new Error(`[${Island.attr.importMount}] expects a default export function: ${url}`);
        }
        await mod.default(target);
      }
    }
  };

  static addInitType(name, fn) {
    this._initTypes[name] = fn;
  }

  // Wraps the hydration DOM swap and must call `swap`, e.g. `(swap, island) => document.startViewTransition(swap)`
  static setSwapBehavior(fn) {
    this._swapFn = fn;
  }

  static _fallback = {};

  static addFallback(selector, fn) {
    this._fallback[selector] = fn;

    // Support: NodeList forEach Chrome 51 Firefox 50 Safari 10
    // Use :defined to inherit ctm()
    let tags = Array.from(this._tagNames);
    if(tags.length) {
      doc.querySelectorAll(tags.map(t => `${t}:defined`).join(",")).forEach(node => {
        node.replaceFallbackContent();
      });
    }
  }

  getFallback() {
    return Object.assign({
      // Support: computed property name Chrome 47 Firefox 34 Safari 8
      // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Object_initializer#browser_compatibility
      [`:not(:defined):not(${this.localName}):not([${Island.attr.defer}])`]: (node, prefix) => {
        let cloned = Island.renameNode(node, prefix + node.localName);

        return () => {
          // Restore original children and shadow DOM
          if(cloned.shadowRoot) {
            node.shadowRoot.append(...cloned.shadowRoot.childNodes);
          }

          node.append(...cloned.childNodes);

          cloned.replaceWith(node);
        };
      }
    }, Island._fallback);
  }

  static renameNode(node, name) {
    // rename (localName is readonly) to prevent custom element init
    let cloned = doc.createElement(name);

    for(let attr of node.getAttributeNames()) {
      cloned.setAttribute(attr, node.getAttribute(attr));
    }

    // Declarative Shadow DOM (with polyfill)
    let sr = node.shadowRoot;
    if(!sr) {
      let tmpl = node.querySelector(":scope > template[shadowrootmode], :scope > template[shadowroot]");
      // Support: (optional) shadowroot Chrome 90–110
      // Support: (optional) shadowrootmode Chrome 111 Firefox 123 Safari 16.4
      if(tmpl) {
        let mode = tmpl.getAttribute("shadowrootmode") || tmpl.getAttribute("shadowroot") || "closed";
        sr = node.attachShadow({ mode }); // default is closed
        sr.appendChild(tmpl.content.cloneNode(true));
      }
    }

    if(sr) {
      // Cheers https://gist.github.com/developit/45c85e9be01e8c3f1a0ec073d600d01e
      cloned.attachShadow({ mode: sr.mode }).append(...sr.childNodes);
    }

    // Keep *same* child nodes to preserve state of children (e.g. details->summary)
    // Support: spread Chrome 46 Firefox 16 Safari 8
    cloned.append(...node.childNodes);

    // Support: replaceWith Chrome 54 Firefox 49 Safari 10
    node.replaceWith(cloned);

    return cloned;
  }

  constructor() {
    super();

    this._ready = resolvers();
    this._fallbackExec = {};
    this._fallbackRestores = [];

    Island._tagNames.add(this.localName);
  }

  // any parents of `el` that are <is-land> with on: conditions
  getParents(el, stopAt = false) {
    let nodes = [];
    while(el = el.parentNode) {
      if(!el || el === doc.body) {
          break;
      } else if(el.matches && el.matches(this.localName)) { // Support: matches Chrome 33 Firefox 34 Safari 8
        if(stopAt && el === stopAt) {
          break;
        }

        if(Conditions.hasConditions(el, Island.attributePrefix)) {
          nodes.push(el);
        }
      }
    }
    return nodes;
  }

  replaceTemplates() {
    let templates = this.querySelectorAll(`template[${Island.attr.template}]`);

    // replace <template> with template content
    for(let tmpl of templates) {
      // if the template is nested inside another child <is-land> inside, skip
      if(this.getParents(tmpl, this).length > 0) {
        continue;
      }

      let value = tmpl.getAttribute(Island.attr.template);
      // get rid of the rest of the content on the island
      if(value === "replace") {
        let children = Array.from(this.childNodes);
        for(let child of children) {
          this.removeChild(child);
        }
        this.appendChild(tmpl.content);
        break;
      } else {
        let html = tmpl.innerHTML;
        if(value === "once" && html) {
          if(Island._once.has(html)) {
            tmpl.remove();
            return;
          }

          Island._once.set(html, true);
        }

        tmpl.replaceWith(tmpl.content);
      }
    }
  }

  async beforeReady() {
    // [type="vue"] (where vue has an import map entry) (previously [autoinit])
    let type = this.getAttribute(Island.attr.type);
    let fn;
    if(type) {
      fn = Island._initTypes[type];
      // if(!fn) {
      //   throw new Error("Invalid [type]: " + type);
      // }
    } else if(this.getAttribute(Island.attr.import)) {
      fn = Island._initTypes["default"]
    }

    if(fn) {
      await fn(this);
    }
  }

  // resolves when all parent islands of node are ready
  async ready(node, parents) {
    if(!Array.isArray(parents)) {
      parents = this.getParents(node);
    }
    return Promise.all(parents.map(p => p.wait()));
  }

  replaceFallbackContent() {
    let prefix = `${this.localName}--`;

    // Support: Object.entries Chrome 54 Firefox 47 Safari 10.1
    for(let [selector, fn] of Object.entries(this.getFallback())) {
      if(this._fallbackExec[selector]) {
        continue;
      }

      // Rename deepest nodes first
      let components = Array.from(this.querySelectorAll(selector)).reverse();
      let nodes = [];

      // with thanks to https://gist.github.com/cowboy/938767
      for(let node of components) {
        // Support: isConnected Chrome 51 Firefox 49 Safari 10
        if(!node.isConnected) {
          continue;
        }

        let parents = this.getParents(node);

        // only fallback if this is the closest island parent.
        if(parents[0] === this) {
          let restore = fn(node, prefix);
          let done;
          let returned = () => {
            if(!done && restore) {
              done = true;
              restore();
            }
          };
          this._fallbackRestores.push(returned);
          nodes.push({node, parents, returned});
        }
      }

      // Restore shallowest nodes first
      for(let {node, parents, returned} of nodes.reverse()) {
        // wait for parent islands
        this.ready(node, parents).then(returned);
      }

      this._fallbackExec[selector] = true;
    }
  }

  wait() {
    return this._ready.promise;
  }

  async connectedCallback() {
    // Only use fallback content when loading conditions in play
    if(Conditions.hasConditions(this, Island.attributePrefix)) {
      // Keep fallback content without initializing the components
      this.replaceFallbackContent();
    }

    await this.hydrate();
  }

  swap() {
    this.replaceTemplates();

    // Restore renamed elements (shallowest first) before init types hydrate them
    for(let restore of this._fallbackRestores.reverse()) {
      restore();
    }
    this._fallbackRestores = [];
  }

  async hydrate() {
    let conditions = [];

    let parents = this.getParents(this);
    if(parents.length) {
      // wait for nearest is-land parent
      conditions.push(parents[0].wait());
    }

    conditions.push(...Conditions.getConditions(this, Island.attributePrefix));

    // Loading conditions must finish before dependencies are loaded
    await Promise.all(conditions);

    let fn = Island._swapFn;
    if(fn) {
      await new Promise(resolve => fn(() => resolve(this.swap()), this));
    } else {
      this.swap();
    }

    await this.beforeReady();

    this._ready.resolve();

    let { ready, defer } = Island.attr;
    this.setAttribute(ready, "");
    // Support: NodeList forEach Chrome 51 Firefox 50 Safari 10
    this.querySelectorAll(`[${defer}]`).forEach(n => n.removeAttribute(defer));
  }
}

class Conditions {
  static _cache = {};

  // Attributes (prefixed with Island.attributePrefix) => Callbacks
  static map = {
    "visible": Conditions.visible,
    "idle": Conditions.idle,
    "load": Conditions.pageLoad,
    "interaction": Conditions.interaction,
    "media": Conditions.media,
    "save-data": Conditions.saveData,
  };

  // Global (not element dependent) conditions share one promise per key
  static cached(key, fn) {
    let c = Conditions._cache;
    return c[key] || (c[key] = fn());
  }

  static hasConditions(node, prefix) {
    return Object.keys(Conditions.map).some(attr => node.hasAttribute(prefix + attr));
  }

  static getConditions(node, prefix) {
    let v = [];
    for(let [attr, fn] of Object.entries(Conditions.map)) {
      let prefixedAttr = prefix + attr;
      if(node.hasAttribute(prefixedAttr)) {
        v.push(fn(node.getAttribute(prefixedAttr), node));
      }
    }

    return v;
  }

  static visible(rootMargin, el) {
    let { promise, resolve } = resolvers();

    // Support: (optional) IntersectionObserver Chrome 58 Firefox 55 Safari 12.1
    if("IntersectionObserver" in win) {
      // rootMargin override e.g. on:visible="200px 0px"
      let observer = new IntersectionObserver(entries => {
        let [entry] = entries;
        if(entry.isIntersecting) {
          observer.unobserve(entry.target);
          resolve();
        }
      }, rootMargin ? { rootMargin } : undefined);

      observer.observe(el);
    } else {
      resolve();
    }

    return promise;
  }

  // Global (not element dependent)
  static pageLoad() {
    return Conditions.cached("load", () => {
      let { promise, resolve } = resolvers();

      if(doc.readyState === "complete") {
        resolve();
      } else {
        // Support: once Chrome 55 Firefox 50 Safari 10
        win.addEventListener("load", () => resolve(), { once: true });
      }

      return promise;
    });
  }

  // Global (not element dependent)
  // TODO fix this to resolve *last* when used with other conditions
  static idle(value) {
    // timeout override (ms) e.g. on:idle="2000", cached separately per timeout
    let timeout = Number(value);
    let hasTimeout = timeout > 0;

    return Conditions.cached(hasTimeout ? "idle:" + timeout : "idle", () => {
      let { promise, resolve } = resolvers();

      if("requestIdleCallback" in win) {
        requestIdleCallback(() => resolve(), hasTimeout ? { timeout } : undefined);
      } else {
        resolve();
      }

      return Promise.all([
        Conditions.pageLoad(), // idle *after* load
        promise,
      ]);
    });
  }

  static interaction(eventOverrides, el) {
    // event overrides e.g. on:interaction="mouseenter"
    let eventsStr = eventOverrides || "click,touchstart";
    let events = eventsStr.split(",").map(entry => entry.trim());

    let { promise, resolve } = resolvers();

    function resolveFn(e) {
      resolve();

      // cleanup the other event handlers
      for(let name of events) {
        el.removeEventListener(name, resolveFn);
      }
    }

    for(let name of events) {
      // Support: once Chrome 55 Firefox 50 Safari 10
      // Support: (optional) passive Chrome 51 Firefox 49 Safari 10
      el.addEventListener(name, resolveFn, { once: true, passive: true });
    }

    return promise;
  }

  // Global (viewport, not element dependent)
  static media(query) {
    return Conditions.cached("media:" + query, () => {
      let { promise, resolve } = resolvers();
      let mm;

      if(!query || !("matchMedia" in win) || (mm = win.matchMedia(query)).matches) {
        resolve();
      } else {
        mm.addListener(e => {
          if(e.matches) {
            resolve();
          }
        });
      }

      return promise;
    });
  }

  // Immediate
  static saveData(expects) {
    let { promise, resolve } = resolvers();

    // Support: (optional) saveData Chrome 65
    if(!("connection" in nav) || nav.connection.saveData === (expects !== "false")) {
      resolve();
    }

    return promise;
  }
}

// Programmatic loading conditions, e.g. `await Island.onvisible(el)` or `await Island.onmedia(query)`
for(let [name, fn] of Object.entries(Conditions.map)) {
  Island["on" + name.replace("-", "")] = (a, b) => a instanceof Node ? fn(b, a) : fn(a, b);
}

if(!(new URL(import.meta.url)).searchParams.has("nodefine")) {
  Island.define();
}

win.Island = Island;

export { Island };
