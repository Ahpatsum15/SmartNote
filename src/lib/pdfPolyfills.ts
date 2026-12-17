/**
 * Pre-import polyfills for PDF.js v6+ across all WebKit / Safari / Chromium engines.
 * Imported as the very first ES module before `pdfjs-dist` evaluates.
 */
(() => {
  const mapProto = Map.prototype as Map<unknown, unknown> & {
    getOrInsert?: (key: unknown, defaultValue: unknown) => unknown;
    getOrInsertComputed?: (key: unknown, callback: (key: unknown) => unknown) => unknown;
  };
  if (typeof mapProto.getOrInsert !== "function") {
    Object.defineProperty(mapProto, "getOrInsert", {
      configurable: true,
      writable: true,
      value(this: Map<unknown, unknown>, key: unknown, defaultValue: unknown) {
        if (this.has(key)) return this.get(key);
        this.set(key, defaultValue);
        return defaultValue;
      },
    });
  }
  if (typeof mapProto.getOrInsertComputed !== "function") {
    Object.defineProperty(mapProto, "getOrInsertComputed", {
      configurable: true,
      writable: true,
      value(
        this: Map<unknown, unknown>,
        key: unknown,
        callback: (key: unknown) => unknown
      ) {
        if (this.has(key)) return this.get(key);
        const computed = callback(key);
        this.set(key, computed);
        return computed;
      },
    });
  }

  const weakMapProto = WeakMap.prototype as WeakMap<object, unknown> & {
    getOrInsert?: (key: object, defaultValue: unknown) => unknown;
    getOrInsertComputed?: (key: object, callback: (key: object) => unknown) => unknown;
  };
  if (typeof weakMapProto.getOrInsert !== "function") {
    Object.defineProperty(weakMapProto, "getOrInsert", {
      configurable: true,
      writable: true,
      value(this: WeakMap<object, unknown>, key: object, defaultValue: unknown) {
        if (this.has(key)) return this.get(key);
        this.set(key, defaultValue);
        return defaultValue;
      },
    });
  }
  if (typeof weakMapProto.getOrInsertComputed !== "function") {
    Object.defineProperty(weakMapProto, "getOrInsertComputed", {
      configurable: true,
      writable: true,
      value(
        this: WeakMap<object, unknown>,
        key: object,
        callback: (key: object) => unknown
      ) {
        if (this.has(key)) return this.get(key);
        const computed = callback(key);
        this.set(key, computed);
        return computed;
      },
    });
  }

  const mathObj = Math as Math & {
    sumPrecise?: (items: Iterable<number>) => number;
  };
  if (typeof mathObj.sumPrecise !== "function") {
    mathObj.sumPrecise = (items: Iterable<number>) => {
      let sum = 0;
      for (const n of items) sum += Number(n);
      return sum;
    };
  }

  const promiseCtor = Promise as PromiseConstructor & {
    withResolvers?: <T>() => {
      promise: Promise<T>;
      resolve: (value: T | PromiseLike<T>) => void;
      reject: (reason?: unknown) => void;
    };
  };
  if (typeof promiseCtor.withResolvers !== "function") {
    promiseCtor.withResolvers = function <T>() {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };
  }

  // URL.parse (used by PDF.js v6 isValidFetchUrl for wasmUrl/cMapUrl/standardFontDataUrl)
  const urlCtor = URL as typeof URL & {
    parse?: (url: string | URL, base?: string | URL) => URL | null;
  };
  if (typeof urlCtor.parse !== "function") {
    urlCtor.parse = (url: string | URL, base?: string | URL) => {
      try {
        return base !== undefined ? new URL(url, base) : new URL(url);
      } catch {
        return null;
      }
    };
  }

  // Response.prototype.bytes (used by PDF.js v6 fetchData/fetchBinaryData for WASM & fonts)
  if (typeof Response !== "undefined") {
    const respProto = Response.prototype as Response & {
      bytes?: () => Promise<Uint8Array>;
    };
    if (typeof respProto.bytes !== "function") {
      Object.defineProperty(respProto, "bytes", {
        configurable: true,
        writable: true,
        async value(this: Response): Promise<Uint8Array> {
          const buf = await this.arrayBuffer();
          return new Uint8Array(buf);
        },
      });
    }
  }
})();

export {};
