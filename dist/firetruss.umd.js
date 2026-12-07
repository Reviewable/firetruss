(function (global, factory) {
  typeof exports === 'object' && typeof module !== 'undefined' ? module.exports = factory(require('lodash'), require('vue')) :
  typeof define === 'function' && define.amd ? define(['lodash', 'vue'], factory) :
  (global = typeof globalThis !== 'undefined' ? globalThis : global || self, global.Truss = factory(global._, global.Vue));
})(this, (function (_, Vue) { 'use strict';

  function _interopDefaultLegacy (e) { return e && typeof e === 'object' && 'default' in e ? e : { default: e }; }

  var ___default = /*#__PURE__*/_interopDefaultLegacy(_);
  var Vue__default = /*#__PURE__*/_interopDefaultLegacy(Vue);

  class LruCacheItem {
    constructor(key, value) {
      this.key = key;
      this.value = value;
      this.touch();
    }

    touch() {
      this.timestamp = Date.now();
    }
  }


  class LruCache {
    constructor(maxSize, pruningSize) {
      this._items = Object.create(null);
      this._size = 0;
      this._maxSize = maxSize;
      this._pruningSize = pruningSize || Math.ceil(maxSize * 0.10);
    }

    has(key) {
      return Boolean(this._items[key]);
    }

    get(key) {
      const item = this._items[key];
      if (!item) return;
      item.touch();
      return item.value;
    }

    set(key, value) {
      const item = this._items[key];
      if (item) {
        item.value = value;
      } else {
        if (this._size >= this._maxSize) this._prune();
        this._items[key] = new LruCacheItem(key, value);
        this._size += 1;
      }
    }

    delete(key) {
      const item = this._items[key];
      if (!item) return;
      delete this._items[key];
      this._size -= 1;
    }

    _prune() {
      const itemsToPrune =
        ___default.default(this._items).toArray().sortBy('timestamp').take(this._pruningSize).value();
      for (const item of itemsToPrune) this.delete(item.key);
    }
  }

  const pathSegments = new LruCache(1000);
  const pathMatchers = {};
  const maxNumPathMatchers = 1000;


  function escapeKey(key) {
    if (!key) return key;
    // eslint-disable-next-line no-control-regex
    return key.toString().replace(/[\x00-\x1f\\.$#[\]\x7f/]/g, char =>
      '\\' + ___default.default.padStart(char.charCodeAt(0).toString(16), 2, '0')
    );
  }

  function unescapeKey(key) {
    if (!key) return key;
    return key.toString().replace(/\\[0-9a-f]{2}/gi, code =>
      String.fromCharCode(parseInt(code.slice(1), 16))
    );
  }

  function escapeKeys(object) {
    // isExtensible check avoids trying to escape references to Firetruss internals.
    if (!(___default.default.isObject(object) && Object.isExtensible(object))) return object;
    let result = object;
    for (const key in object) {
      if (!Object.hasOwn(object, key)) continue;
      const value = object[key];
      const escapedKey = escapeKey(key);
      const escapedValue = escapeKeys(value);
      if (escapedKey !== key || escapedValue !== value) {
        if (result === object) result = ___default.default.clone(object);
        result[escapedKey] = escapedValue;
        if (result[key] === value) delete result[key];
      }
    }
    return result;
  }

  function joinPath() {
    const segments = [];
    for (let segment of arguments) {
      if (!___default.default.isString(segment)) segment = '' + segment;
      if (segment.charAt(0) === '/') segments.splice(0, segments.length);
      segments.push(segment);
    }
    if (segments[0] === '/') segments[0] = '';
    return segments.join('/');
  }

  function splitPath(path, leaveSegmentsEscaped) {
    const key = (leaveSegmentsEscaped ? 'esc:' : '') + path;
    let segments = pathSegments.get(key);
    if (!segments) {
      segments = path.split('/');
      if (!leaveSegmentsEscaped) segments = ___default.default.map(segments, unescapeKey);
      pathSegments.set(key, segments);
    }
    return segments;
  }


  class PathMatcher {
    constructor(pattern) {
      this.variables = [];
      const prefixMatch = ___default.default.endsWith(pattern, '/$*');
      if (prefixMatch) pattern = pattern.slice(0, -3);
      const pathTemplate = pattern.replace(/\/\$[^/]*/g, match => {
        if (match.length > 1) this.variables.push(match.slice(1));
        return '\u0001';
      });
      Object.freeze(this.variables);
      if (/[.$#[\]]|\\(?![0-9a-f][0-9a-f])/i.test(pathTemplate)) {
        throw new Error('Path pattern has unescaped keys: ' + pattern);
      }
      this._regex = new RegExp(
        // eslint-disable-next-line no-control-regex
        '^' + pathTemplate.replace(/\u0001/g, '/([^/]+)') + (prefixMatch ? '($|/)' : '$'));
    }

    match(path) {
      this._regex.lastIndex = 0;
      const match = this._regex.exec(path);
      if (!match) return;
      const bindings = {};
      for (let i = 0; i < this.variables.length; i++) {
        bindings[this.variables[i]] = unescapeKey(match[i + 1]);
      }
      return bindings;
    }

    test(path) {
      return this._regex.test(path);
    }

    toString() {
      return this._regex.toString();
    }
  }

  function makePathMatcher(pattern) {
    let matcher = pathMatchers[pattern];
    if (!matcher) {
      matcher = new PathMatcher(pattern);
      // Minimal pseudo-LRU behavior, since we don't expect to actually fill up the cache.
      if (___default.default.size(pathMatchers) === maxNumPathMatchers) delete pathMatchers[___default.default.keys(pathMatchers)[0]];
      pathMatchers[pattern] = matcher;
    }
    return matcher;
  }

  // 4.1.2 is the first worker that delivers auth results in the order Firebase reported them, which
  // the serialized certifications in `MetaTree` rely on to tell a call's own answer from a background
  // change.
  const MIN_WORKER_VERSION = '4.1.2';


  // Whether a worker at `version` satisfies `minimum`:  the major versions must match precisely, and
  // the minor and patch must be greater than or equal.  Each component is compared as a number, since
  // comparing the digits as text gets two-digit components wrong:  a patch of '10' sorts below '2'.
  // An unparseable version yields nothing, which the caller treats as one it can't judge rather than
  // as incompatible.
  function isVersionSufficient(version, minimum) {
    const worker = parseVersion(version);
    const min = parseVersion(minimum);
    if (!worker || !min) return;
    return worker.major === min.major && (
      worker.minor > min.minor || worker.minor === min.minor && worker.patch >= min.patch
    );
  }

  function parseVersion(version) {
    const parts = version.match(/^(\d+)\.(\d+)\.(\d+)(-.*)?$/);
    if (!parts) return;
    return {major: ___default.default.toNumber(parts[1]), minor: ___default.default.toNumber(parts[2]), patch: ___default.default.toNumber(parts[3])};
  }


  class Snapshot {
    constructor({path, value, exists, writeSerial}) {
      this._path = path;
      this._value = value;
      this._exists = value === undefined ? exists || false : value !== null;
      this._writeSerial = writeSerial;
    }

    get path() {
      return this._path;
    }

    get exists() {
      return this._exists;
    }

    get value() {
      if (this._value === undefined) throw new Error('Value omitted from snapshot');
      return this._value;
    }

    get key() {
      if (this._key === undefined) this._key = unescapeKey(this._path.replace(/.*\//, ''));
      return this._key;
    }

    get writeSerial() {
      return this._writeSerial;
    }
  }


  class Bridge {
    constructor(webWorker) {
      this._idCounter = 0;
      this._deferreds = {};
      this._suspended = false;
      this._servers = {};
      this._callbacks = {};
      this._log = ___default.default.noop;
      this._inboundMessages = [];
      this._outboundMessages = [];
      this._flushMessageQueue = this._flushMessageQueue.bind(this);
      this._port = webWorker.port || webWorker;
      this._shared = !!webWorker.port;
      this._dead = undefined;
      Object.seal(this);
      this._port.onmessage = this._receive.bind(this);
    }

    init(lockName, config) {
      const items = [];
      try {
        const storage = window.localStorage || window.sessionStorage;
        if (!storage) throw new Error('localStorage and sessionStorage not available');
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          items.push({key, value: storage.getItem(key)});
        }
      } catch {
        // Some browsers don't like us accessing local storage -- nothing we can do.
      }
      return this._send({msg: 'init', storage: items, config, lockName}).then(response => {
        if (isVersionSufficient(response.version, MIN_WORKER_VERSION) === false) {
          return Promise.reject(new Error(
            `Incompatible Firetruss worker version: ${response.version} ` +
            `(${MIN_WORKER_VERSION} or better required)`
          ));
        }
        if (response.livenessLockName) {
          navigator.locks.request(response.livenessLockName, () => {
            this.crash({error: {
              name: 'Error', message: 'worker terminated', extra: {shared: this._shared}
            }});
          });
        }
        return response;
      });
    }

    suspend(suspended) {
      if (suspended === undefined) suspended = true;
      if (this._suspended === suspended) return;
      this._suspended = suspended;
      if (!suspended) {
        this._receiveMessages(this._inboundMessages);
        this._inboundMessages = [];
        if (this._outboundMessages.length) Promise.resolve().then(this._flushMessageQueue);
      }
    }

    enableLogging(fn) {
      if (fn) {
        if (fn === true) {
          fn = console.log.bind(console);
          this._send({msg: 'enableFirebaseLogging', value: true});
        }
        this._log = fn;
      } else {
        this._send({msg: 'enableFirebaseLogging', value: false});
        this._log = ___default.default.noop;
      }
    }

    _send(message) {
      message.id = ++this._idCounter;
      let promise;
      if (this._dead) {
        return Promise.reject(this._dead);
      } else if (message.oneWay) {
        promise = Promise.resolve();
      } else {
        promise = new Promise((resolve, reject) => {
          this._deferreds[message.id] = {resolve, reject};
        });
        const deferred = this._deferreds[message.id];
        deferred.promise = promise;
        deferred.params = message;
      }
      if (!this._outboundMessages.length && !this._suspended) {
        Promise.resolve().then(this._flushMessageQueue);
      }
      this._log('send:', message);
      this._outboundMessages.push(message);
      return promise;
    }

    _flushMessageQueue() {
      this._log('flush:', this._outboundMessages.length, 'messages');
      try {
        this._port.postMessage(this._outboundMessages);
        this._outboundMessages = [];
      } catch (e) {
        this._log('flush failed:', e);
        e.extra = {messages: this._outboundMessages};
        throw e;
      }
    }

    _receive(event) {
      if (this._dead) return;
      if (this._suspended) {
        this._inboundMessages = this._inboundMessages.concat(event.data);
      } else {
        this._receiveMessages(event.data);
      }
    }

    _receiveMessages(messages) {
      for (const message of messages) {
        this._log('recv:', message);
        const fn = this[message.msg];
        if (!___default.default.isFunction(fn)) throw new Error('Unknown message: ' + message.msg);
        fn.call(this, message);
      }
    }

    bindExposedFunction(name) {
      return (function() {
        return this._send({msg: 'call', name, args: Array.prototype.slice.call(arguments)});
      }).bind(this);
    }

    resolve(message) {
      const deferred = this._deferreds[message.id];
      if (!deferred) throw new Error('Received resolution to inexistent Firebase call');
      delete this._deferreds[message.id];
      deferred.resolve(message.result);
    }

    reject(message) {
      const deferred = this._deferreds[message.id];
      if (!deferred) throw new Error('Received rejection of inexistent Firebase call');
      delete this._deferreds[message.id];
      deferred.reject(errorFromJson(message.error, deferred.params));
    }

    crash(message) {
      let details = `Internal worker error: ${message.error.name}: ${message.error.message}`;
      if (message.error.cause) details += ` (caused by ${message.error.cause})`;
      this._dead = new Error(details);
      if (message.error.extra) this._dead.extra = message.error.extra;
      ___default.default.forEach(this._deferreds, ({reject}) => {reject(this._dead);});
      this._deferreds = {};
      throw this._dead;
    }

    updateLocalStorage({items}) {
      try {
        const storage = window.localStorage || window.sessionStorage;
        for (const item of items) {
          if (item.value === null) {
            storage.removeItem(item.key);
          } else {
            storage.setItem(item.key, item.value);
          }
        }
      } catch {
        // If we're denied access, there's nothing we can do.
      }
    }

    trackServer(rootUrl) {
      if (Object.hasOwn(this._servers, rootUrl)) return Promise.resolve();
      const server = this._servers[rootUrl] = {authListeners: []};
      const authCallbackId = this._registerCallback(this._authCallback.bind(this, server));
      this._send({msg: 'onAuth', url: rootUrl, callbackId: authCallbackId});
    }

    _authCallback(server, auth) {
      server.auth = auth;
      for (const listener of server.authListeners) listener(auth);
    }

    onAuth(rootUrl, callback, context) {
      const listener = callback.bind(context);
      listener.callback = callback;
      listener.context = context;
      this._servers[rootUrl].authListeners.push(listener);
      listener(this.getAuth(rootUrl));
    }

    offAuth(rootUrl, callback, context) {
      const authListeners = this._servers[rootUrl].authListeners;
      for (let i = 0; i < authListeners.length; i++) {
        const listener = authListeners[i];
        if (listener.callback === callback && listener.context === context) {
          authListeners.splice(i, 1);
          break;
        }
      }
    }

    getAuth(rootUrl) {
      return this._servers[rootUrl].auth;
    }

    authWithCustomToken(url, authToken) {
      return this._send({msg: 'authWithCustomToken', url, authToken});
    }

    authAnonymously(url) {
      return this._send({msg: 'authAnonymously', url});
    }

    unauth(url) {
      return this._send({msg: 'unauth', url});
    }

    set(url, value, writeSerial) {return this._send({msg: 'set', url, value, writeSerial});}
    update(url, value, writeSerial) {return this._send({msg: 'update', url, value, writeSerial});}

    once(url, writeSerial) {
      return this._send({msg: 'once', url, writeSerial}).then(snapshot => new Snapshot(snapshot));
    }

    on(listenerKey, url, spec, eventType, snapshotCallback, cancelCallback, context, options) {
      const handle = {
        listenerKey, eventType, snapshotCallback, cancelCallback, context,
        params: {msg: 'on', listenerKey, url, spec, eventType, options}
      };
      const callback = this._onCallback.bind(this, handle);
      this._registerCallback(callback, handle);
      // Keep multiple IDs to allow the same snapshotCallback to be reused.
      snapshotCallback.__callbackIds = snapshotCallback.__callbackIds || [];
      snapshotCallback.__callbackIds.push(handle.id);
      this._send({
        msg: 'on', listenerKey, url, spec, eventType, callbackId: handle.id, options
      }).catch(error => {
        callback(error);
      });
    }

    off(listenerKey, url, spec, eventType, snapshotCallback, context) {
      const idsToDeregister = [];
      let callbackId;
      if (snapshotCallback) {
        callbackId = this._findAndRemoveCallbackId(
          snapshotCallback, handle => ___default.default.isMatch(handle, {listenerKey, eventType, context})
        );
        if (!callbackId) return Promise.resolve();  // no-op, never registered or already deregistered
        idsToDeregister.push(callbackId);
      } else {
        for (const id of ___default.default.keys(this._callbacks)) {
          const handle = this._callbacks[id];
          if (handle.listenerKey === listenerKey && (!eventType || handle.eventType === eventType)) {
            idsToDeregister.push(id);
          }
        }
      }
      // Nullify callbacks first, then deregister after off() is complete.  We don't want any
      // callbacks in flight from the worker to be invoked while the off() is processing, but we don't
      // want them to throw an exception either.
      for (const id of idsToDeregister) this._nullifyCallback(id);
      return this._send({msg: 'off', listenerKey, url, spec, eventType, callbackId}).then(() => {
        for (const id of idsToDeregister) this._deregisterCallback(id);
      });
    }

    _onCallback(handle, error, snapshotJson) {
      if (error) {
        this._deregisterCallback(handle.id);
        const e = errorFromJson(error, handle.params);
        if (handle.cancelCallback) {
          handle.cancelCallback.call(handle.context, e);
        } else {
          console.error(e);
        }
      } else {
        handle.snapshotCallback.call(handle.context, new Snapshot(snapshotJson));
      }
    }

    transaction(url, oldValue, relativeUpdates, writeSerial) {
      return this._send(
        {msg: 'transaction', url, oldValue, relativeUpdates, writeSerial}
      ).then(result => {
        if (result.snapshots) {
          result.snapshots = ___default.default.map(result.snapshots, jsonSnapshot => new Snapshot(jsonSnapshot));
        }
        return result;
      });
    }

    onDisconnect(url, method, value) {
      return this._send({msg: 'onDisconnect', url, method, value});
    }

    bounceConnection() {
      return this._send({msg: 'bounceConnection'});
    }

    callback({id, args}) {
      const handle = this._callbacks[id];
      if (!handle) throw new Error('Unregistered callback: ' + id);
      handle.callback.apply(null, args);
    }

    _registerCallback(callback, handle) {
      handle = handle || {};
      handle.callback = callback;
      handle.id = `cb${++this._idCounter}`;
      this._callbacks[handle.id] = handle;
      return handle.id;
    }

    _nullifyCallback(id) {
      this._callbacks[id].callback = ___default.default.noop;
    }

    _deregisterCallback(id) {
      delete this._callbacks[id];
    }

    _findAndRemoveCallbackId(callback, predicate) {
      if (!callback.__callbackIds) return;
      let i = 0;
      while (i < callback.__callbackIds.length) {
        const id = callback.__callbackIds[i];
        const handle = this._callbacks[id];
        if (!handle) {
          callback.__callbackIds.splice(i, 1);
          continue;
        }
        if (predicate(handle)) {
          callback.__callbackIds.splice(i, 1);
          return id;
        }
        i += 1;
      }
    }
  }


  function errorFromJson(json, params) {
    if (!json || ___default.default.isError(json)) return json;
    const error = new Error(json.message);
    try {
      error.params = params;
      for (const propertyName in json) {
        if (propertyName === 'message' || !Object.hasOwn(json, propertyName)) continue;
        try {
          error[propertyName] = json[propertyName];
        } catch {
          error.extra = error.extra || {};
          error.extra[propertyName] = json[propertyName];
        }
      }
    } catch (e) {
      if (!/object is not extensible/.test(e.message)) throw e;
    }
    return error;
  }

  /* eslint-disable no-use-before-define */

  const EMPTY_ANNOTATIONS = {};
  Object.freeze(EMPTY_ANNOTATIONS);


  class Handle {
    constructor(tree, path, annotations) {
      this._tree = tree;
      this._path = path.replace(/^\/*/, '/').replace(/\/$/, '') || '/';
      if (annotations) {
        this._annotations = annotations;
        Object.freeze(annotations);
      }
    }

    get $ref() {return this;}
    get key() {
      if (!this._key) this._key = unescapeKey(this._path.replace(/.*\//, ''));
      return this._key;
    }

    get path() {return this._path;}
    get _pathPrefix() {return this._path === '/' ? '' : this._path;}
    get parent() {
      return new Reference(this._tree, this._path.replace(/\/[^/]*$/, ''), this._annotations);
    }

    get annotations() {
      return this._annotations || EMPTY_ANNOTATIONS;
    }

    child() {
      if (!arguments.length) return this;
      const segments = [];
      for (const key of arguments) {
        if (___default.default.isNil(key)) return;
        segments.push(escapeKey(key));
      }
      return new Reference(
        this._tree, `${this._pathPrefix}/${segments.join('/')}`,
        this._annotations
      );
    }

    children() {
      if (!arguments.length) return this;
      const escapedKeys = [];
      for (let i = 0; i < arguments.length; i++) {
        const arg = arguments[i];
        if (___default.default.isArray(arg)) {
          const mapping = {};
          const subPath = this._pathPrefix + (escapedKeys.length ? `/${escapedKeys.join('/')}` : '');
          const rest = ___default.default.slice(arguments, i + 1);
          for (const key of arg) {
            const subRef =
              new Reference(this._tree, `${subPath}/${escapeKey(key)}`, this._annotations);
            const subMapping = subRef.children.apply(subRef, rest);
            if (subMapping) mapping[key] = subMapping;
          }
          return mapping;
        }
        if (___default.default.isNil(arg)) return;
        escapedKeys.push(escapeKey(arg));
      }
      return new Reference(
        this._tree, `${this._pathPrefix}/${escapedKeys.join('/')}`, this._annotations);
    }

    peek(callback) {
      return this._tree.truss.peek(this, callback);
    }

    match(pattern) {
      return makePathMatcher(pattern).match(this.path);
    }

    test(pattern) {
      return makePathMatcher(pattern).test(this.path);
    }

    isEqual(that) {
      if (!(that instanceof Handle)) return false;
      return this._tree === that._tree && this.toString() === that.toString() &&
        ___default.default.isEqual(this._annotations, that._annotations);
    }

    belongsTo(truss) {
      return this._tree.truss === truss;
    }
  }


  class Query extends Handle {
    constructor(tree, path, spec, annotations) {
      super(tree, path, annotations);
      this._spec = this._copyAndValidateSpec(spec);
      const queryTerms = ___default.default(this._spec)
        .map((value, key) => `${key}=${encodeURIComponent(JSON.stringify(value))}`)
        .sortBy()
        .join('&');
      this._string = `${this._path}?${queryTerms}`;
      Object.freeze(this);
    }

    // Vue-bound
    get ready() {
      return this._tree.isQueryReady(this);
    }

    get constraints() {
      return this._spec;
    }

    annotate(annotations) {
      return new Query(
        this._tree, this._path, this._spec, ___default.default.assign({}, this._annotations, annotations));
    }

    _copyAndValidateSpec(spec) {
      if (!spec.by) throw new Error('Query needs "by" clause: ' + JSON.stringify(spec));
      if (('at' in spec) + ('from' in spec) + ('to' in spec) > 1) {
        throw new Error(
          'Query must contain at most one of "at", "from", or "to" clauses: ' + JSON.stringify(spec));
      }
      if (('first' in spec) + ('last' in spec) > 1) {
        throw new Error(
          'Query must contain at most one of "first" or "last" clauses: ' + JSON.stringify(spec));
      }
      if (!___default.default.some(['at', 'from', 'to', 'first', 'last'], clause => clause in spec)) {
        throw new Error(
          'Query must contain at least one of "at", "from", "to", "first", or "last" clauses: ' +
          JSON.stringify(spec));
      }
      spec = ___default.default.clone(spec);
      if (spec.by !== '$key' && spec.by !== '$value') {
        if (!(spec.by instanceof Reference)) {
          throw new Error('Query "by" value must be a reference: ' + spec.by);
        }
        let childPath = spec.by.toString();
        if (!___default.default.startsWith(childPath, this._path)) {
          throw new Error(
            'Query "by" value must be a descendant of target reference: ' + spec.by);
        }
        childPath = childPath.slice(this._path.length).replace(/^\/?/, '');
        if (!___default.default.includes(childPath, '/')) {
          throw new Error(
            'Query "by" value must not be a direct child of target reference: ' + spec.by);
        }
        spec.by = childPath.replace(/.*?\//, '');
      }
      Object.freeze(spec);
      return spec;
    }


    toString() {return this._string;}
    toJSON() {return `query → ${this.toString()}`;}
  }


  class Reference extends Handle {

    constructor(tree, path, annotations) {
      super(tree, path, annotations);
      Object.freeze(this);
    }

    get ready() {return this._tree.isReferenceReady(this);}  // Vue-bound
    get value() {return this._tree.getObject(this.path);}  // Vue-bound
    toString() {return this._path;}
    toJSON() {return `reference → ${this.toString()}`;}

    annotate(annotations) {
      return new Reference(this._tree, this._path, ___default.default.assign({}, this._annotations, annotations));
    }

    query(spec) {
      return new Query(this._tree, this._path, spec, this._annotations);
    }

    set(value) {
      this._checkForUndefinedPath();
      return this._tree.update(this, 'set', {[this.path]: value});
    }

    update(values) {
      this._checkForUndefinedPath();
      return this._tree.update(this, 'update', values);
    }

    override(value) {
      this._checkForUndefinedPath();
      return this._tree.update(this, 'override', {[this.path]: value});
    }

    commit(updateFunction) {
      this._checkForUndefinedPath();
      return this._tree.commit(this, updateFunction);
    }

    _checkForUndefinedPath() {
      if (this.path === '/undefined') throw new Error('Invalid path for operation: ' + this.path);
    }
  }

  const SERVER_TIMESTAMP = Object.freeze({'.sv': 'timestamp'});

  function isTrussEqual(a, b) {
    return ___default.default.isEqualWith(a, b, isTrussValueEqual);
  }

  function isTrussValueEqual(a, b) {
    if (a === b || a === undefined || a === null || b === undefined || b === null ||
        a.$truss || b.$truss) return a === b;
    if (a.isEqual) return a.isEqual(b);
  }

  function copyPrototype(a, b) {
    for (const prop of Object.getOwnPropertyNames(a.prototype)) {
      if (prop === 'constructor') continue;
      Object.defineProperty(b.prototype, prop, Object.getOwnPropertyDescriptor(a.prototype, prop));
    }
  }

  class StatItem {
    constructor(name) {
      ___default.default.assign(this, {name, numRecomputes: 0, numUpdates: 0, computeTime: 0, updateTime: 0});
    }

    add(item) {
      this.computeTime += item.computeTime;
      this.updateTime += item.updateTime;
      this.numUpdates += item.numUpdates;
      this.numRecomputes += item.numRecomputes;
    }

    get runtime() {
      return this.computeTime + this.updateTime;
    }

    get runtimePerRecompute() {
      return this.numRecomputes ? this.computeTime / this.numRecomputes : 0;
    }

    get runtimePerUpdate() {
      return this.numUpdates ? this.updateTime / this.numUpdates : 0;
    }

    toLogParts(totals) {
      return [
        `${this.name}:`, ` ${(this.runtime / 1000).toFixed(2)}s`,
        `(${(this.runtime / totals.runtime * 100).toFixed(1)}%)`,
        ` ${this.numUpdates} upd /`, `${this.numRecomputes} runs`,
        `(${(this.numUpdates / this.numRecomputes * 100).toFixed(1)}%)`,
        ` ${this.runtimePerRecompute.toFixed(2)}ms / run`,
        ` ${this.runtimePerUpdate.toFixed(2)}ms / upd`
      ];
    }
  }

  class Stats {
    constructor() {
      this._items = {};
    }

    for(name) {
      if (!this._items[name]) this._items[name] = new StatItem(name);
      return this._items[name];
    }

    get list() {
      return ___default.default(this._items).values().sortBy(item => -item.runtime).value();
    }

    log(n = 10) {
      let stats = this.list;
      if (!stats.length) return;
      const totals = new StatItem('=== Total');
      ___default.default.forEach(stats, stat => {totals.add(stat);});
      stats = ___default.default.take(stats, n);
      const above = new StatItem('--- Above');
      ___default.default.forEach(stats, stat => {above.add(stat);});
      const lines = ___default.default.map(stats, item => item.toLogParts(totals));
      lines.push(above.toLogParts(totals));
      lines.push(totals.toLogParts(totals));
      const widths = ___default.default.map(___default.default.range(lines[0].length), i => ___default.default(lines).map(line => line[i].length).max());
      ___default.default.forEach(lines, line => {
        console.log(___default.default.map(line, (column, i) => ___default.default.padStart(column, widths[i])).join(' '));
      });
    }

    wrap(getter, className, propName) {
      const item = this.for(`${className}.${propName}`);
      return function() {
        /* eslint-disable no-invalid-this */
        const startTime = performance.now();
        const oldValue = this._computedWatchers && this._computedWatchers[propName].value;
        try {
          const newValue = getter.call(this);
          if (!isTrussEqual(oldValue, newValue)) item.numUpdates += 1;
          return newValue;
        } finally {
          item.computeTime += performance.now() - startTime;
          item.numRecomputes += 1;
        }
      };
    }
  }

  var stats = new Stats();

  class Connector {
    constructor(scope, connections, tree, method, refs) {
      Object.freeze(connections);
      this._scope = scope;
      this._connections = connections;
      this._tree = tree;
      this._method = method;

      this._subConnectors = {};
      this._disconnects = {};
      this._data = {};
      this._vue = new Vue__default.default({data: {
        descriptors: {},
        refs: refs || {},
        values: ___default.default.mapValues(connections, ___default.default.constant(undefined))
      }});
      // allow instance-level overrides of destroy() method
      this.destroy = this.destroy;  // eslint-disable-line no-self-assign
      Object.seal(this);

      this._linkScopeProperties();

      ___default.default.forEach(connections, (descriptor, key) => {
        if (___default.default.isFunction(descriptor)) {
          this._bindComputedConnection(key, descriptor);
        } else {
          this._connect(key, descriptor);
        }
      });
    }

    get ready() {
      return ___default.default.every(this._connections, (ignored, key) => {
        const descriptor = this._vue.descriptors[key];
        if (!descriptor) return false;
        if (descriptor instanceof Handle) return descriptor.ready;
        return this._subConnectors[key].ready;
      });
    }

    get at() {
      return this._vue.refs;
    }

    get data() {
      return this._data;
    }

    destroy() {
      this._unlinkScopeProperties();
      ___default.default.forEach(this._connections, (descriptor, key) => {this._disconnect(key);});
      this._vue.$destroy();
    }

    _linkScopeProperties() {
      const dataProperties = ___default.default.mapValues(this._connections, (unused, key) => ({
        configurable: true, enumerable: false, get: () => {
          const descriptor = this._vue.descriptors[key];
          if (descriptor instanceof Reference) return descriptor.value;
          return this._vue.values[key];
        }
      }));
      Object.defineProperties(this._data, dataProperties);
      if (this._scope) {
        for (const key in this._connections) {
          if (key in this._scope) {
            throw new Error(`Property already defined on connection target: ${key}`);
          }
        }
        Object.defineProperties(this._scope, dataProperties);
        if (this._scope.__ob__) this._scope.__ob__.dep.notify();
      }
    }

    _unlinkScopeProperties() {
      if (!this._scope) return;
      ___default.default.forEach(this._connections, (descriptor, key) => {
        delete this._scope[key];
      });
    }

    _bindComputedConnection(key, fn) {
      const connectionStats = stats.for(`connection.at.${key}`);
      const getter = this._computeConnection.bind(this, fn, connectionStats);
      const update = this._updateComputedConnection.bind(this, key, fn, connectionStats);
      this._vue.$watch(getter, update, {immediate: true});
    }

    _computeConnection(fn, connectionStats) {
      const startTime = performance.now();
      try {
        return flattenRefs(fn.call(this._scope));
      } finally {
        connectionStats.computeTime += performance.now() - startTime;
        connectionStats.numRecomputes += 1;
      }
    }

    _updateComputedConnection(key, value, connectionStats) {
      const newDescriptor = ___default.default.isFunction(value) ? value(this._scope) : value;
      const oldDescriptor = this._vue.descriptors[key];
      const descriptorChanged = !isTrussEqual(oldDescriptor, newDescriptor);
      if (!descriptorChanged) return;
      if (connectionStats && descriptorChanged) connectionStats.numUpdates += 1;
      if (!newDescriptor) {
        this._disconnect(key);
        return;
      }
      if (newDescriptor instanceof Handle || !___default.default.has(this._subConnectors, key)) {
        this._disconnect(key);
        this._connect(key, newDescriptor);
      } else {
        this._subConnectors[key]._updateConnections(newDescriptor);
      }
      Vue__default.default.set(this._vue.descriptors, key, newDescriptor);
    }

    _updateConnections(connections) {
      ___default.default.forEach(connections, (descriptor, key) => {
        this._updateComputedConnection(key, descriptor);
      });
      ___default.default.forEach(this._connections, (descriptor, key) => {
        if (!___default.default.has(connections, key)) this._updateComputedConnection(key);
      });
      this._connections = connections;
    }

    _connect(key, descriptor) {
      Vue__default.default.set(this._vue.descriptors, key, descriptor);
      if (!descriptor) return;
      Vue__default.default.set(this._vue.values, key, undefined);
      if (descriptor instanceof Reference) {
        Vue__default.default.set(this._vue.refs, key, descriptor);
        this._disconnects[key] = this._tree.connectReference(descriptor, this._method);
      } else if (descriptor instanceof Query) {
        Vue__default.default.set(this._vue.refs, key, descriptor);
        const updateFn = this._updateQueryValue.bind(this, key);
        this._disconnects[key] = this._tree.connectQuery(descriptor, updateFn, this._method);
      } else {
        const subScope = {}, subRefs = {};
        Vue__default.default.set(this._vue.refs, key, subRefs);
        const subConnector = this._subConnectors[key] =
          new Connector(subScope, descriptor, this._tree, this._method, subRefs);
        // Use a truss.observe here instead of this._vue.$watch so that the "immediate" execution
        // actually takes place after we've captured the unwatch function, in case the subConnector
        // is ready immediately.
        const unobserve = this._disconnects[key] = this._tree.truss.observe(
          () => subConnector.ready,
          subReady => {
            if (!subReady) return;
            unobserve();
            delete this._disconnects[key];
            Vue__default.default.set(this._vue.values, key, subScope);
          }
        );
      }
    }

    _disconnect(key) {
      Vue__default.default.delete(this._vue.refs, key);
      this._updateRefValue(key, undefined);
      if (___default.default.has(this._subConnectors, key)) {
        this._subConnectors[key].destroy();
        delete this._subConnectors[key];
      }
      if (this._disconnects[key]) this._disconnects[key]();
      delete this._disconnects[key];
      Vue__default.default.delete(this._vue.descriptors, key);
    }

    _updateRefValue(key, value) {
      if (this._vue.values[key] !== value) {
        Vue__default.default.set(this._vue.values, key, value);
      }
    }

    _updateQueryValue(key, childKeys) {
      if (!this._vue.values[key]) {
        Vue__default.default.set(this._vue.values, key, {});
      }
      const subScope = this._vue.values[key];
      for (const childKey in subScope) {
        if (!Object.hasOwn(subScope, childKey)) continue;
        if (!___default.default.includes(childKeys, childKey)) {
          Vue__default.default.delete(subScope, childKey);
        }
      }
      const object = this._tree.getObject(this._vue.descriptors[key].path);
      for (const childKey of childKeys) {
        if (Object.hasOwn(subScope, childKey)) continue;
        Vue__default.default.set(subScope, childKey, object[childKey]);
      }
    }

  }

  function flattenRefs(refs) {
    if (!refs) return;
    if (refs instanceof Handle) return refs.toString();
    return ___default.default.mapValues(refs, flattenRefs);
  }

  function wrapPromiseCallback(callback) {
    return function() {
      try {
        // eslint-disable-next-line no-invalid-this
        return Promise.resolve(callback.apply(this, arguments));
      } catch (e) {
        return Promise.reject(e);
      }
    };
  }

  function promiseCancel(promise, cancel) {
    promise = promiseFinally(promise, () => {cancel = null;});
    promise.cancel = () => {
      if (!cancel) return;
      cancel();
      cancel = null;
    };
    propagatePromiseProperty(promise, 'cancel');
    return promise;
  }

  function propagatePromiseProperty(promise, propertyName) {
    const originalThen = promise.then, originalCatch = promise.catch;
    promise.then = (onResolved, onRejected) => {
      const derivedPromise = originalThen.call(promise, onResolved, onRejected);
      derivedPromise[propertyName] = promise[propertyName];
      propagatePromiseProperty(derivedPromise, propertyName);
      return derivedPromise;
    };
    promise.catch = onRejected => {
      const derivedPromise = originalCatch.call(promise, onRejected);
      derivedPromise[propertyName] = promise[propertyName];
      propagatePromiseProperty(derivedPromise, propertyName);
      return derivedPromise;
    };
    return promise;
  }

  function promiseFinally(promise, onFinally) {
    if (!onFinally) return promise;
    onFinally = wrapPromiseCallback(onFinally);
    return promise.then(result => {
      return onFinally().then(() => result);
    }, error => {
      return onFinally().then(() => Promise.reject(error));
    });
  }

  const INTERCEPT_KEYS = [
    'read', 'write', 'auth', 'set', 'update', 'commit', 'connect', 'peek', 'authenticate',
    'unauthenticate', 'certify', 'all'
  ];

  const EMPTY_ARRAY = [];


  class SlowHandle {
    constructor(operation, delay, callback) {
      this._operation = operation;
      this._delay = delay;
      this._callback = callback;
      this._fired = false;
    }

    initiate() {
      this.cancel();
      this._fired = false;
      const elapsed = Date.now() - this._operation._startTimestamp;
      this._timeoutId = setTimeout(() => {
        this._fired = true;
        this._callback(this._operation);
      }, this._delay - elapsed);
    }

    cancel() {
      if (this._fired) this._callback(this._operation);
      if (this._timeoutId) clearTimeout(this._timeoutId);
    }
  }


  class Operation {
    constructor(type, method, target, operand) {
      this._type = type;
      this._method = method;
      this._target = target;
      this._operand = operand;
      this._ready = false;
      this._running = false;
      this._ended = false;
      this._tries = 0;
      this._startTimestamp = Date.now();
      this._slowHandles = [];
      this._onBeforeResults = EMPTY_ARRAY;
    }

    get onBeforeResults() {return this._onBeforeResults;}

    get type() {return this._type;}
    get method() {return this._method;}
    get target() {return this._target;}
    get targets() {
      if (this._method !== 'update') return [this._target];
      return ___default.default.map(this._operand, (value, escapedPathFragment) => {
        return new Reference(
          this._target._tree, joinPath(this._target.path, escapedPathFragment),
          this._target._annotations);
      });
    }

    get operand() {return this._operand;}
    get ready() {return this._ready;}
    get running() {return this._running;}
    get ended() {return this._ended;}
    get tries() {return this._tries;}
    get error() {return this._error;}

    onSlow(delay, callback) {
      const handle = new SlowHandle(this, delay, callback);
      this._slowHandles.push(handle);
      handle.initiate();
    }

    _setRunning(value) {
      this._running = value;
    }

    _setEnded(value) {
      this._ended = value;
    }

    _markReady(ending) {
      this._ready = true;
      if (!ending) this._tries = 0;
      ___default.default.forEach(this._slowHandles, handle => handle.cancel());
    }

    _clearReady() {
      // Temporarily set ready to correctly reset previously triggered slow handles.
      this._ready = true;
      this._startTimestamp = Date.now();
      ___default.default.forEach(this._slowHandles, handle => handle.initiate());
      this._ready = false;
    }

    _incrementTries() {
      this._tries++;
    }
  }


  class Dispatcher {
    constructor(bridge) {
      this._bridge = bridge;
      this._callbacks = {};
      Object.freeze(this);
    }

    intercept(interceptKey, callbacks) {
      if (!___default.default.includes(INTERCEPT_KEYS, interceptKey)) {
        throw new Error('Unknown intercept operation type: ' + interceptKey);
      }
      const badCallbackKeys =
        ___default.default.difference(___default.default.keys(callbacks), ['onBefore', 'onAfter', 'onError', 'onFailure']);
      if (badCallbackKeys.length) {
        throw new Error('Unknown intercept callback types: ' + badCallbackKeys.join(', '));
      }
      const wrappedCallbacks = {
        onBefore: this._addCallback('onBefore', interceptKey, callbacks.onBefore),
        onAfter: this._addCallback('onAfter', interceptKey, callbacks.onAfter),
        onError: this._addCallback('onError', interceptKey, callbacks.onError),
        onFailure: this._addCallback('onFailure', interceptKey, callbacks.onFailure)
      };
      return this._removeCallbacks.bind(this, interceptKey, wrappedCallbacks);
    }

    _addCallback(stage, interceptKey, callback) {
      if (!callback) return;
      const key = this._getCallbacksKey(stage, interceptKey);
      const wrappedCallback = wrapPromiseCallback(callback);
      (this._callbacks[key] || (this._callbacks[key] = [])).push(wrappedCallback);
      return wrappedCallback;
    }

    _removeCallback(stage, interceptKey, wrappedCallback) {
      if (!wrappedCallback) return;
      const key = this._getCallbacksKey(stage, interceptKey);
      if (this._callbacks[key]) ___default.default.pull(this._callbacks[key], wrappedCallback);
    }

    _removeCallbacks(interceptKey, wrappedCallbacks) {
      ___default.default.forEach(wrappedCallbacks, (wrappedCallback, stage) => {
        this._removeCallback(stage, interceptKey, wrappedCallback);
      });
    }

    _getCallbacks(stage, operationType, method) {
      return [].concat(
        this._callbacks[this._getCallbacksKey(stage, method)] || EMPTY_ARRAY,
        this._callbacks[this._getCallbacksKey(stage, operationType)] || EMPTY_ARRAY,
        this._callbacks[this._getCallbacksKey(stage, 'all')] || EMPTY_ARRAY
      );
    }

    _getCallbacksKey(stage, interceptKey) {
      return `${stage}_${interceptKey}`;
    }

    // `onOperation`, if given, is called with the operation as soon as it exists, so that a caller
    // can read state off it, such as the `onBefore` verdicts, even when the operation fails before
    // its executor runs.
    execute(operationType, method, target, operand, executor, {onOperation} = {}) {
      executor = wrapPromiseCallback(executor);
      const operation = this.createOperation(operationType, method, target, operand);
      if (onOperation) onOperation(operation);
      return this.begin(operation).then(onBeforeResults => {
        const executeWithRetries = () => {
          return executor(onBeforeResults)
            .catch(e => this._retryOrEnd(operation, e).then(executeWithRetries));
        };
        return executeWithRetries();
      }).then(result => this.end(operation).then(() => result));
    }

    createOperation(operationType, method, target, operand) {
      return new Operation(operationType, method, target, operand);
    }

    // Resolves with the `onBefore` handler results, so that an executor can make decisions based on
    // them;  `certify` uses this to let a handler reject the candidate user.  All handlers are
    // awaited before the results are delivered, so one handler's verdict can't race another's
    // asynchronous setup.  The verdicts reached before a failure are recorded on the operation, so
    // that a caller can still act on them;  see `MetaTree._certify`.
    // Every handler settles before any of them is acted on, and the first failure is reported once
    // they're all in.  This matters most for `certify`, whose handlers mutate auth state:  acting on
    // one's refusal while a sibling is still installing a key for the same candidate would leave the
    // two out of step.  A handler that never settles therefore holds its operation, which is the
    // right outcome:  that's a bug in the handler, and rescuing it would depend on an unrelated
    // sibling happening to reject.
    begin(operation) {
      const results = [];
      return Promise.all(___default.default.map(
        this._getCallbacks('onBefore', operation.type, operation.method),
        (onBefore, index) => Promise.resolve()
          .then(() => onBefore(operation))
          .then(result => {results[index] = result;}, error => error)
      )).then(errors => {
        operation._onBeforeResults = results;
        const failure = ___default.default.find(errors, error => !___default.default.isUndefined(error));
        if (failure) return this.end(operation, failure);
        if (!operation.ended) operation._setRunning(true);
        return results;
      });
    }

    markReady(operation) {
      operation._markReady();
    }

    clearReady(operation) {
      operation._clearReady();
    }

    retry(operation, error) {
      operation._incrementTries();
      operation._error = error;
      return Promise.all(___default.default.map(
        this._getCallbacks('onError', operation.type, operation.method),
        onError => onError(operation, error)
      )).then(results => {
        // If the operation ended in the meantime, bail.  This will cause the caller to attempt to
        // fail the operation, but since it's already ended the call to end() with an error will be a
        // no-op.
        if (operation.ended) return;
        const retrying = ___default.default.some(results);
        if (retrying) delete operation._error;
        return retrying;
      });
    }

    _retryOrEnd(operation, error) {
      return this.retry(operation, error).then(result => {
        if (!result) return this.end(operation, error);
      }, e => this.end(operation, e));
    }

    end(operation, error) {
      if (operation.ended) return Promise.resolve();
      operation._setRunning(false);
      operation._setEnded(true);
      if (error) {
        operation._error = error;
      } else {
        // In case we're racing with a retry(), wipe out the error.
        delete operation._error;
      }
      // Every after handler settles before the operation is done with, as in `begin`: cleanup is part
      // of the turn, so ending it while one of them is still running would let the next turn overlap
      // work that hasn't finished.  The first failure becomes the operation's error.
      return Promise.all(___default.default.map(
        this._getCallbacks('onAfter', operation.type, operation.method),
        onAfter => Promise.resolve()
          .then(() => onAfter(operation))
          .then(___default.default.constant(undefined), e => e)
      )).then(errors => {
        const failure = ___default.default.find(errors, e => !___default.default.isUndefined(e));
        if (failure) operation._error = failure;
        return this._afterEnd(operation);
      });
    }

    _afterEnd(operation) {
      operation._markReady(true);
      if (!operation.error) return Promise.resolve();
      const onFailureCallbacks = this._getCallbacks('onFailure', operation.type, operation.method);
      if (onFailureCallbacks) {
        setTimeout(() => {
          ___default.default.forEach(onFailureCallbacks, onFailure => onFailure(operation));
        }, 0);
      }
      return Promise.reject(operation.error);
    }
  }

  const ALPHABET = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';

  const getRandomValues = window.crypto && window.crypto.getRandomValues &&
    window.crypto.getRandomValues.bind(window.crypto);

  class KeyGenerator {
    constructor() {
      this._lastUniqueKeyTime = 0;
      this._lastRandomValues = [];
    }

    generateUniqueKey(now) {
      now = now || Date.now();
      const chars = new Array(20);
      let prefix = now;
      for (let i = 7; i >= 0; i--) {
        chars[i] = ALPHABET.charAt(prefix & 0x3f);  // eslint-disable-line no-bitwise
        prefix = Math.floor(prefix / 64);
      }
      if (now === this._lastUniqueKeyTime) {
        let i = 11;
        while (i >= 0 && this._lastRandomValues[i] === 63) {
          this._lastRandomValues[i] = 0;
          i -= 1;
        }
        if (i === -1) {
          throw new Error('Internal assertion failure: ran out of unique IDs for this millisecond');
        }
        this._lastRandomValues[i] += 1;
      } else {
        this._lastUniqueKeyTime = now;
        if (getRandomValues) {
          const array = new Uint8Array(12);
          getRandomValues(array);
          for (let i = 0; i < 12; i++) {
            // eslint-disable-next-line no-bitwise
            this._lastRandomValues[i] = array[i] & (i ? 0x3f : 0x0f);
          }
        } else {
          for (let i = 0; i < 12; i++) {
            // Make sure to leave some space for incrementing in the top nibble.
            this._lastRandomValues[i] = Math.floor(Math.random() * (i ? 64 : 16));
          }
        }
      }
      for (let i = 0; i < 12; i++) {
        chars[i + 8] = ALPHABET[this._lastRandomValues[i]];
      }
      return chars.join('');
    }
  }

  // Thrown by `authenticate()` when a `certify` interceptor rejected the candidate user.  The
  // candidate is never published, and the sign-out that clears it out runs before this is raised, so
  // a failure of that sign-out takes precedence over this error.
  const AUTH_REJECTED = 'AUTH_REJECTED';


  class MetaTree {
    constructor(rootUrl, tree, bridge, dispatcher) {
      this._rootUrl = rootUrl;
      this._tree = tree;
      this._dispatcher = dispatcher;
      this._bridge = bridge;
      this._vue = new Vue__default.default({data: {$root: {
        connected: undefined, timeOffset: 0, user: undefined, userid: undefined,
        nowAtInterval(intervalMillis) {
          const key = 'now' + intervalMillis;
          if (!Object.hasOwn(this, key)) {
            const update = () => {
              Vue__default.default.set(this, key, Date.now() + this.timeOffset);
            };
            update();
            setInterval(update, intervalMillis);
          }
          return this[key];
        }
      }}});

      this._auth = {
        // Set once the app has issued an auth call of its own, so that the bridge's initial auth
        // change callback can be ignored as superseded.  A counter isn't needed:  client calls are
        // fully serialized below, and callbacks are assigned to whichever call is outstanding.
        callIssued: false,
        initialAuthChangeReceived: false,
        // Certifications are serialized on this promise, in the order the bridge delivers them.
        changePromise: Promise.resolve(),
        // Client-issued auth calls are serialized on this one, which spans each call's whole
        // operation:  its interceptors, its RPC, and the certification result it reports.  Waiting
        // only on `changePromise` would let a second call's RPC go out while the first is still in
        // flight, since a call's own callback need not have arrived yet.
        callPromise: Promise.resolve(),
        // The collector of the client-issued call whose request is currently in flight, if any:
        // calls are serialized, so there's at most one.  It gathers the failures of the
        // certifications delivered while that request was outstanding, so that the call reports its
        // own failure rather than a predecessor's or a later background one.  The certification queue
        // always recovers from a failure, so one bad certification can't wedge those behind it.
        collector: undefined
      };

      bridge.onAuth(rootUrl, this._handleAuthChange, this);

      this._connectInfoProperty('serverTimeOffset', 'timeOffset');
      this._connectInfoProperty('connected', 'connected');
      Object.freeze(this);
    }

    get root() {
      return this._vue.$data.$root;
    }

    destroy() {
      this._bridge.offAuth(this._rootUrl, this._handleAuthChange, this);
      this._vue.$destroy();
    }

    authenticate(token) {
      return this._runAuthCall(collect => this._dispatcher.execute(
        'auth', 'authenticate', new Reference(this._tree, '/'), token, () => collect(
          () => token ?
            this._bridge.authWithCustomToken(this._rootUrl, token) :
            this._bridge.authAnonymously(this._rootUrl)
        )
      ));
    }

    unauthenticate() {
      return this._runAuthCall(
        collect => this._signOut(
          collect, user => this._enqueueCertification(() => this._certify(user), ___default.default.noop)));
    }

    // Runs a client-issued auth call with exclusive ownership of the certification queue.  Calls are
    // serialized over their whole operation, since the bridge can deliver a callback and resolve the
    // call's RPC in the same batch, so which of the two a change belongs to is only decidable from
    // the order they arrive in;  the worker guarantees that order from 4.1.2 on, which is what
    // `MIN_WORKER_VERSION` enforces.  Nested calls are not supported;  a `certify` interceptor that
    // needs to reject its user returns `false` instead of signing out itself.
    _runAuthCall(run) {
      this._auth.callIssued = true;
      const previousCall = this._auth.callPromise;
      const result = previousCall.catch(___default.default.noop).then(() => this._startAuthCall(run));
      // Keep the queue moving even if this call fails, so one rejection can't wedge the calls behind
      // it.  The caller still sees the rejection through `result`.
      this._auth.callPromise = result.catch(___default.default.noop);
      return result;
    }

    // Runs one call once it owns the queue.  Any certifications still in flight belong to whoever
    // came before, so they're drained to a standstill before this call runs:  resetting the chain
    // would orphan them, letting a stale certification publish after a newer callback was already
    // discarded as a duplicate against a root it hadn't updated yet.
    //
    // A call owns the auth changes delivered between its request going out and that request settling.
    // Both edges are the request's own, which is what makes them meaningful:  a change delivered
    // before the request existed can't answer it, and one delivered after the response can't have
    // been provoked by it either.  Anything outside that interval is background work.
    _startAuthCall(run) {
      const collector = {failure: undefined, owned: []};
      // The collected failure is reported from inside the executor, so the enclosing operation sees
      // it:  the certification answering a call is part of that call's outcome, so `authenticate`
      // interceptors have to get their `onError` and `onFailure` for it.
      //
      // Each attempt drains first and opens the collector after:  `Dispatcher` reruns the executor to
      // retry, so every attempt issues its own request, and one that skipped the drain would let a
      // certification queued during an earlier attempt run its cleanup against the newer request.
      // Until a request goes out no callback can be its answer, which is why the collector opens only
      // once the drain is done.
      const collect = issueRpc => this._settleChangePromise().then(() => {
        this._auth.collector = collector;
        // The attempt concludes either way once the request settles, but its own failure outranks a
        // certification failure it provoked: a forced sign-out that couldn't reach the bridge matters
        // more than the rejection that caused it.
        return Promise.resolve().then(issueRpc).then(
          result => this._concludeAttempt(collector).then(() => result),
          error => this._concludeAttempt(collector).catch(___default.default.noop).then(() => Promise.reject(error))
        );
      });
      // No release needed here:  the collector is only ever set inside `collect`, and
      // `_concludeAttempt` clears it on both of that call's settlement paths.
      return run(collect);
    }

    // Waits for the certification queue to stop growing, not merely for its current tail:  settling
    // one certification can enqueue the next one, and a call must not start or finish while any of
    // them is still in flight.
    _settleChangePromise() {
      const tail = this._auth.changePromise;
      return tail.catch(___default.default.noop).then(() => {
        if (this._auth.changePromise !== tail) return this._settleChangePromise();
      });
    }

    // Concludes one attempt at a call, once its request has settled.  Ownership ends here, so that a
    // callback delivered afterwards belongs to whoever comes next, and then the certifications this
    // call already owns are awaited:  its own answer may still be in its interceptors, and that
    // outcome is part of the call's result.  The collector is left clean either way, since
    // `Dispatcher` reruns the executor to retry and this outcome says nothing about the next one.
    _concludeAttempt(collector) {
      if (this._auth.collector === collector) this._auth.collector = undefined;
      return this._settleOwnedCertifications(collector).then(() => {
        const failure = collector.failure;
        collector.failure = undefined;
        if (failure) return Promise.reject(failure);
      });
    }

    // Waits for the certifications assigned to this call, and only those.  Draining the whole chain
    // would also wait on the background ones behind them and adopt their failures.
    _settleOwnedCertifications(collector) {
      if (!collector.owned.length) return Promise.resolve();
      const owned = collector.owned;
      collector.owned = [];
      return Promise.all(___default.default.map(owned, promise => promise.catch(___default.default.noop)))
        .then(() => this._settleOwnedCertifications(collector));
    }

    _handleAuthChange(user) {
      const supersededChange = !this._auth.initialAuthChangeReceived && this._auth.callIssued;
      if (user !== undefined) this._auth.initialAuthChangeReceived = true;
      if (supersededChange) return;
      // Serialize certifications.  The bridge doesn't await our auth listeners, so consecutive
      // callbacks would otherwise overlap:  a second certification could run its interceptors and
      // publish while an earlier one is still in its own onBefore, letting the two land out of
      // order.  The duplicate-user check has to wait for our turn too, or a change queued behind a
      // pending one would be discarded by comparing against a root the queue hasn't updated yet.
      // Attributed as it's delivered, not when its turn comes up:  ownership is about whether this
      // change arrived while a request was in flight, and by the time the turn runs that request may
      // have settled and handed the window to somebody else.  A certification running before a
      // request went out, or after its response arrived, is background work and belongs to no call.
      const collector = this._auth.collector;
      // The failure goes to the call that owns this change, if any, so that the call can report it.
      // The first failure stands:  everything in the window was provoked by that one request, so a
      // later success says nothing about an earlier failure, and the sign-out clearing a rejected
      // candidate must not bury the rejection that asked for it.
      const promise = this._enqueueCertification(
        () => {
          if (this.root.user === user) return false;
          return this._certify(user);
        },
        collector ? error => {
          if (!collector.failure) collector.failure = error;
        } : ___default.default.noop
      );
      if (collector) collector.owned.push(promise);
      return promise;
    }

    // Runs the certification for a candidate user.  A `certify` interceptor rejects the candidate by
    // returning literal `false` from `onBefore`;  every handler is awaited before the verdict is
    // acted on, so a rejecting handler can't race another handler's asynchronous key setup.  A
    // rejected user is never published:  it's signed out from within this turn instead, so that the
    // sign-out doesn't queue behind the certification that asked for it.
    _certify(user) {
      // Recorded by the executor rather than read off the operation's result, so that the decision
      // survives a failure in the `certify` hooks that run after it.  An `onAfter` that throws must
      // not leave a rejected candidate signed in at the worker:  the sign-out is what keeps Firebase
      // and the client in step, and the app can't detect the mismatch if it never happens.
      // The verdicts come off the operation rather than the executor's argument, so a refusal still
      // counts when a sibling handler failed before the executor could run.  `Dispatcher` holds the
      // turn until every handler has settled either way, so the cleanup below can't race one that is
      // still installing a key for the candidate being refused.
      let certifying;
      const refuses = () => !!user && ___default.default.some(certifying.onBeforeResults, result => result === false);
      return this._dispatcher.execute(
        'auth', 'certify', new Reference(this._tree, '/'), user, onBeforeResults => {
          if (user && ___default.default.some(onBeforeResults, result => result === false)) return false;
          if (this.root.user === user) return false;
          if (user) Object.freeze(user);
          this.root.user = user;
          this.root.userid = user && user.uid;
          return true;
        },
        {onOperation: operation => {certifying = operation;}}
      ).then(
        published => refuses() ? this._signOutRejected() : published,
        // A hook failure still has to clear out a candidate that was refused, whether the executor
        // got to record that or a sibling handler failed before it ran:  leaving the worker signed in
        // as a user the app refused desyncs it from the client with nothing to detect it.  The
        // sign-out reports its own failure if it has one, and otherwise the hook error stands.
        error => {
          if (!refuses()) return Promise.reject(error);
          return this._signOut().then(() => Promise.reject(error));
        }
      );
    }

    // Runs `certify` after the certifications already queued, and leaves the queue pointing at it so
    // the next one lines up behind.  `absorb` decides what the queue does with a failure, which is
    // always swallowed there so one bad certification can't wedge those behind it;  the caller still
    // sees it through the returned promise.
    _enqueueCertification(certify, absorb) {
      const promise = this._auth.changePromise.catch(___default.default.noop).then(certify);
      this._auth.changePromise = promise.catch(absorb);
      return promise;
    }

    // Clears out a rejected candidate and reports the rejection.  A failure of the sign-out is the
    // more urgent one, so it's let through in place of the rejection.
    _signOutRejected() {
      return this._signOut().then(() => {
        const error = new Error('Authentication rejected');
        error.code = AUTH_REJECTED;
        return Promise.reject(error);
      });
    }

    // The guts of `unauthenticate()`, usable from inside a certification turn.  The whole flow is
    // wrapped in an `auth/unauthenticate` operation, null certification included, so that every
    // logout failure reaches an `onFailure` with `op.method === 'unauthenticate'` even when the
    // enclosing authentication error is caught.
    // `certifyNull` is how the pre-emptive null certification is scheduled.  A public logout queues
    // it with the bridge's own certifications, so a callback arriving while its hooks run can't
    // certify and republish the user whose key the cleanup is releasing.  Cleanup for a refused
    // candidate passes the default instead:  it already owns the turn, and queueing would deadlock
    // behind itself.
    _signOut(collect = run => run(), certifyNull = user => this._certify(user)) {
      return this._dispatcher.execute(
        'auth', 'unauthenticate', new Reference(this._tree, '/'), undefined, () => {
          // Signal the user change to null pre-emptively.  This is what the Firebase SDK does as
          // well, since it lets the app tear down user-required connections before the user is
          // actually deauthed, which can prevent spurious permission denied errors.  An already-null
          // client user says nothing about the worker, which may well still be signed in, so the
          // bridge sign-out below runs either way.
          //
          // Only the bridge request is wrapped:  this certification can wait on its own interceptors,
          // and a callback arriving during that wait predates the request, so it's background work
          // rather than this call's result.
          return certifyNull(null).then(() => collect(() => this._bridge.unauth(this._rootUrl)));
        }
      );
    }

    _connectInfoProperty(property, attribute) {
      const url = new URL(this._rootUrl);
      url.pathname = encodeURI(`/.info/${property}`);
      this._bridge.on(url.href, url.href, null, 'value', snap => {
        this.root[attribute] = snap.value;
      });
    }
  }

  // These are defined separately for each object so they're not included in Value below.
  const RESERVED_VALUE_PROPERTY_NAMES = {__ob__: true};

  const UNSUPPORTED_LIFECYCLE_METHODS = new Set([
    'beforeMount', 'mounted', 'beforeUpdate', 'updated', 'activated', 'deactivated', 'errorCaptured'
  ]);
  const UNSUPPORTED_LIFECYCLE_HOOKS =
    new Set(___default.default.map(UNSUPPORTED_LIFECYCLE_METHODS, method => `hook:${method}`));

  const LAST_COMPUTED_VALUE = Symbol('last-computed-value');

  // Holds properties that we're going to set on a model object that's being created right now as soon
  // as it's been created, but that we'd like to be accessible in the constructor.  The object
  // prototype's getters will pick those up until they get overridden in the instance.
  let creatingObjectProperties;

  let currentPropertyFrozen;


  class BaseValue {
    get $info() {return this.$truss.info;}
    get $store() {return this.$truss.store;}  // access indirectly to leave dependency trace
    get $now() {return this.$truss.now;}

    $newKey() {return this.$truss.newKey();}

    $intercept(actionType, callbacks) {
      if (this.$destroyed) throw new Error('Object already destroyed');
      const unintercept = this.$truss.intercept(actionType, callbacks);
      const uninterceptAndRemoveFinalizer = () => {
        unintercept();
        this.$off('hook:destroyed', uninterceptAndRemoveFinalizer);
      };
      this.$on('hook:destroyed', uninterceptAndRemoveFinalizer);
      return uninterceptAndRemoveFinalizer;
    }

    $connect(scope, connections) {
      if (this.$destroyed) throw new Error('Object already destroyed');
      if (!connections) {
        connections = scope;
        scope = undefined;
      }
      const connector = this.$truss.connect(scope, wrapConnections(this, connections));
      const originalDestroy = connector.destroy;
      const destroy = () => {
        this.$off('hook:destroyed', destroy);
        return originalDestroy.call(connector);
      };
      this.$on('hook:destroyed', destroy);
      connector.destroy = destroy;
      return connector;
    }

    $peek(target, callback) {
      if (this.$destroyed) throw new Error('Object already destroyed');
      const promise = promiseFinally(
        this.$truss.peek(target, callback), () => {this.$off('hook:destroyed', promise.cancel);}
      );
      this.$on('hook:destroyed', promise.cancel);
      return promise;
    }

    $observe(subjectFn, callbackFn, options) {
      if (this.$destroyed) throw new Error('Object already destroyed');
      let unobserveAndRemoveFinalizer;

      const unobserve = this.$truss.observe(() => {
        this.$$touchThis();
        return subjectFn.call(this);
      }, callbackFn.bind(this), {...options, vm: this});

      unobserveAndRemoveFinalizer = () => {  // eslint-disable-line prefer-const
        unobserve();
        this.$off('hook:destroyed', unobserveAndRemoveFinalizer);
      };
      this.$on('hook:destroyed', unobserveAndRemoveFinalizer);
      return unobserveAndRemoveFinalizer;
    }

    $when(expression, options) {
      if (this.$destroyed) throw new Error('Object already destroyed');
      const promise = promiseFinally(
        this.$truss.when(() => {
          this.$$touchThis();
          return expression.call(this);
        }, options),
        () => {this.$off('hook:destroyed', promise.cancel);}
      );
      this.$on('hook:destroyed', promise.cancel);
      return promise;
    }
  }


  class Value {
    get $parent() {return creatingObjectProperties.$parent.value;}
    get $path() {return creatingObjectProperties.$path.value;}
    get $truss() {
      Object.defineProperty(this, '$truss', {value: this.$parent.$truss});
      return this.$truss;
    }

    get $ref() {
      Object.defineProperty(this, '$ref', {value: new Reference(this.$truss._tree, this.$path)});
      return this.$ref;
    }

    get $refs() {return this.$ref;}
    get $key() {
      Object.defineProperty(
        this, '$key', {value: unescapeKey(this.$path.slice(this.$path.lastIndexOf('/') + 1))});
      return this.$key;
    }

    get $data() {return this;}
    get $hidden() {return false;}  // eslint-disable-line lodash/prefer-constant
    get $empty() {return ___default.default.isEmpty(this.$data);}
    get $keys() {return ___default.default.keys(this.$data);}
    get $values() {return ___default.default.values(this.$data);}
    get $ready() {return this.$ref.ready;}
    get $overridden() {return false;}  // eslint-disable-line lodash/prefer-constant

    $nextTick() {
      if (this.$destroyed) throw new Error('Object already destroyed');
      const promise = promiseFinally(
        this.$truss.nextTick(), () => {this.$off('hook:destroyed', promise.cancel);}
      );
      this.$on('hook:destroyed', promise.cancel);
      return promise;
    }

    $freezeComputedProperty() {
      if (!___default.default.isBoolean(currentPropertyFrozen)) {
        throw new Error('Cannot freeze a computed property outside of its getter function');
      }
      currentPropertyFrozen = true;
    }

    get $lastComputedValue() {
      if (!___default.default.isBoolean(currentPropertyFrozen)) {
        throw new Error(
          'Cannot use last computed value of a property outside of its getter function');
      }
      return LAST_COMPUTED_VALUE;
    }

    $set(value) {return this.$ref.set(value);}
    $update(values) {return this.$ref.update(values);}
    $override(values) {return this.$ref.override(values);}
    $commit(options, updateFn) {return this.$ref.commit(options, updateFn);}

    $$touchThis() {
      /* eslint-disable no-unused-expressions */
      if (this.__ob__) {
        this.__ob__.dep.depend();
      } else if (this.$parent) {
        (Object.hasOwn(this.$parent, '$data') ? this.$parent.$data : this.$parent)[this.$key];
      } else {
        this.$store;
      }
      /* eslint-enable no-unused-expressions */
    }

    get $destroyed() {  // eslint-disable-line lodash/prefer-constant
      return false;
    }

    $on(event, callback) {
      if (this.$destroyed) throw new Error('Object already destroyed');
      if (UNSUPPORTED_LIFECYCLE_HOOKS.has(event)) {
        throw new Error(`Models don't support the "${event}" lifecycle event`);
      }
      (this.$$hooks[event] = this.$$hooks[event] || []).push(callback);
      return this;
    }

    $once(event, callback) {
      const object = this;
      function cb(...args) {
        object.$off(event, cb);
        callback(...args);
      }
      cb.fn = callback;
      return this.$on(event, cb);
    }

    $off(event, callback) {
      if (event) {
        if (callback) {
          if (___default.default.isArray(event)) {
            for (const ev of event) this.$off(ev, callback);
          } else if (this.$$hooks[event]) {
            const callbacks = this.$$hooks[event];
            for (let i = 0; i < callbacks.length; i++) {
              const cb = callbacks[i];
              if (cb === callback || cb.fn === callback) {
                callbacks.splice(i, 1);
                break;
              }
            }
          }
        } else {
          delete this.$$hooks[event];
        }
      } else {
        for (const key of ___default.default.keys(this.$$hooks)) delete this.$$hooks[key];
      }
      return this;
    }

    $emit(event, ...args) {
      return emitEvent(this, event, args);
    }

    get $$hooks() {
      Object.defineProperty(this, '$$hooks', {
        value: {}, writable: false, enumerable: false, configurable: false
      });
      return this.$$hooks;
    }
  }

  function emitEvent(object, event, args, onError) {
    if (Object.hasOwn(object, '$$hooks')) {
      // Some callbacks remove themselves from the array, so clone it before iterating.
      ___default.default.forEach(___default.default.clone(object.$$hooks[event]), callback => {
        if (callback.$once && callback.$once[event]) {
          callback.$once[event] -= 1;
          object.$off(event, callback);
        }
        try {
          callback(...args);
        } catch (error) {
          if (!onError) throw error;
          onError(error);
        }
      });
    }
    return object;
  }

  copyPrototype(BaseValue, Value);

  ___default.default.forEach(Value.prototype, (prop, name) => {
    Object.defineProperty(
      Value.prototype, name, {value: prop, enumerable: false, configurable: false, writable: false});
  });


  class ErrorWrapper {
    constructor(error) {
      this.error = error;
    }
  }


  class FrozenWrapper {
    constructor(value) {
      this.value = value;
    }
  }


  class Modeler {
    constructor(vue, debug) {
      this._vue = vue;
      this._trie = {Class: Value};
      this._debug = debug;
      Object.freeze(this);
    }

    init(classes, rootAcceptable) {
      if (___default.default.isPlainObject(classes)) {
        const inferredMounts = new Map();
        ___default.default.forEach(classes, (Class, path) => {
          if (Object.hasOwn(Class, '$trussMount')) return;
          let mounts = inferredMounts.get(Class);
          if (!mounts) {
            mounts = [];
            inferredMounts.set(Class, mounts);
          }
          mounts.push(path);
        });
        classes = ___default.default.values(classes);
        for (const [Class, mounts] of inferredMounts) {
          Object.defineProperty(Class, '$trussMount', {
            value: mounts, configurable: true, enumerable: true, writable: true
          });
        }
      }
      classes = ___default.default.uniq(classes);
      const injectedPathVariables = new Map();
      ___default.default.forEach(
        classes, Class => this._mountClass(Class, rootAcceptable, injectedPathVariables));
      this._decorateTrie(this._trie);
    }

    destroy() {/* empty */}

    _getMount(path, scaffold, predicate) {
      const segments = splitPath(path, true);
      let node;
      for (const segment of segments) {
        let child = segment ?
          node.children && (node.children[segment] || !scaffold && node.children.$) : this._trie;
        if (!child) {
          if (!scaffold) return;
          node.children = node.children || {};
          child = node.children[segment] = {Class: Value};
        }
        node = child;
        if (predicate && predicate(node)) break;
      }
      return node;
    }

    _findMount(predicate, node) {
      if (!node) node = this._trie;
      if (predicate(node)) return node;
      for (const childKey of ___default.default.keys(node.children)) {
        const result = this._findMount(predicate, node.children[childKey]);
        if (result) return result;
      }
    }

    _decorateTrie(node) {
      ___default.default.forEach(node.children, child => {
        this._decorateTrie(child);
        if (child.local || child.localDescendants) node.localDescendants = true;
      });
    }

    _augmentClass(Class, injectedPathVariables) {
      let computedProperties;
      let proto = Class.prototype;
      while (proto && proto.constructor !== Object) {
        const injectedVariables = injectedPathVariables.get(proto);
        for (const name of Object.getOwnPropertyNames(proto)) {
          const descriptor = Object.getOwnPropertyDescriptor(proto, name);
          if (name.charAt(0) === '$') {
            if (___default.default.isEqual(descriptor, Object.getOwnPropertyDescriptor(Value.prototype, name)) ||
                injectedVariables && injectedVariables.get(name) === descriptor.get) {
              continue;
            }
            throw new Error(`Property names starting with "$" are reserved: ${Class.name}.${name}`);
          }
          if (UNSUPPORTED_LIFECYCLE_METHODS.has(name) && ___default.default.isFunction(proto[name])) {
            throw new Error(`Models don't support the "${name}" lifecycle method`);
          }
          if (descriptor.get && !(computedProperties && computedProperties[name])) {
            (computedProperties || (computedProperties = {}))[name] = {
              name, fullName: `${proto.constructor.name}.${name}`, get: descriptor.get,
              set: descriptor.set
            };
          }
        }
        proto = Object.getPrototypeOf(proto);
      }
      for (const name of Object.getOwnPropertyNames(Value.prototype)) {
        if (name === 'constructor' || Object.hasOwn(Class.prototype, name)) continue;
        Object.defineProperty(
          Class.prototype, name, Object.getOwnPropertyDescriptor(Value.prototype, name));
      }
      return computedProperties;
    }

    _mountClass(Class, rootAcceptable, injectedPathVariables) {
      const computedProperties = this._augmentClass(Class, injectedPathVariables);
      const allVariables = [];
      let mounts = Class.$trussMount;
      if (!mounts) throw new Error(`Class ${Class.name} lacks a $trussMount static property`);
      if (!___default.default.isArray(mounts)) mounts = [mounts];
      ___default.default.forEach(mounts, mount => {
        if (___default.default.isString(mount)) mount = {path: mount};
        if (!rootAcceptable && mount.path === '/') {
          throw new Error('Data root already accessed, too late to mount class');
        }
        const matcher = makePathMatcher(mount.path);
        for (const variable of matcher.variables) {
          if (variable === '$' || variable.charAt(1) === '$') {
            throw new Error(`Invalid variable name: ${variable}`);
          }
          if (variable.charAt(0) === '$' && (
            ___default.default.has(Value.prototype, variable) || RESERVED_VALUE_PROPERTY_NAMES[variable]
          )) {
            throw new Error(`Variable name conflicts with built-in property or method: ${variable}`);
          }
          allVariables.push(variable);
        }
        const escapedKey = mount.path.match(/\/([^/]*)$/)[1];
        if (escapedKey.charAt(0) === '$') {
          if (mount.placeholder) {
            throw new Error(
              `Class ${Class.name} mounted at wildcard ${escapedKey} cannot be a placeholder`);
          }
        } else if (!___default.default.has(mount, 'placeholder')) {
          mount.placeholder = {};
        }
        const targetMount = this._getMount(mount.path.replace(/\$[^/]*/g, '$'), true);
        if (targetMount.matcher && (
          targetMount.escapedKey === escapedKey ||
          targetMount.escapedKey.charAt(0) === '$' && escapedKey.charAt(0) === '$'
        )) {
          throw new Error(
            `Multiple classes mounted at ${mount.path}: ${targetMount.Class.name}, ${Class.name}`);
        }
        ___default.default.assign(
          targetMount, {Class, matcher, computedProperties, escapedKey},
          ___default.default.pick(mount, 'placeholder', 'local', 'keysUnsafe', 'hidden'));
      });
      let injectedVariables = injectedPathVariables.get(Class.prototype);
      if (!injectedVariables) {
        injectedVariables = new Map();
        injectedPathVariables.set(Class.prototype, injectedVariables);
      }
      ___default.default(allVariables).uniq().forEach(variable => {
        const getter = () => {
          return creatingObjectProperties ?
            creatingObjectProperties[variable] && creatingObjectProperties[variable].value :
            undefined;
        };
        Object.defineProperty(Class.prototype, variable, {get: getter});
        injectedVariables.set(variable, getter);
      });
    }

    /**
     * Creates a Truss object and sets all its basic properties: path segment variables, user-defined
     * properties, and computed properties.  The latter two will be enumerable so that Vue will pick
     * them up and make the reactive.
     */
    createObject(path, properties) {
      const mount = this._getMount(path) || {Class: Value};
      try {
        if (mount.matcher) {
          const match = mount.matcher.match(path);
          for (const variable in match) {
            properties[variable] = {value: match[variable]};
          }
        }

        const previousProperties = creatingObjectProperties;
        let object;
        creatingObjectProperties = properties;
        try {
          object = new mount.Class();
        } finally {
          creatingObjectProperties = previousProperties;
        }

        if (mount.keysUnsafe) {
          properties.$data = {value: Object.create(null), configurable: true, enumerable: true};
        }
        if (mount.hidden) properties.$hidden = {value: true};
        if (mount.computedProperties) {
          ___default.default.forEach(mount.computedProperties, prop => {
            properties[prop.name] = this._buildComputedPropertyDescriptor(object, prop);
          });
        }

        return object;
      } catch (e) {
        try {
          e.extra = ___default.default.assign({
            mount, properties, className: mount.Class && mount.Class.name
          }, e.extra);
        } catch {
          // Preserve the original exception if it can't carry diagnostics.
        }
        throw e;
      }
    }

    _buildComputedPropertyDescriptor(object, prop) {
      const propertyStats = stats.for(prop.fullName);

      let value, pendingPromise;
      let writeAllowed = false;

      const initialize = () => {
        let unwatchNow = false;
        const compute = computeValue.bind(object, prop, propertyStats);
        compute.toString = ___default.default.constant(`compute ${prop.fullName}`);
        let unwatch = () => {unwatchNow = true;};
        unwatch = this._vue.$watch(compute, newValue => {
          if (object.$destroyed) {
            unwatch();
            return;
          }
          if (pendingPromise) {
            if (pendingPromise.cancel) pendingPromise.cancel();
            pendingPromise = undefined;
          }
          if (___default.default.isObject(newValue) && ___default.default.isFunction(newValue.then)) {
            const promise = newValue.then(finalValue => {
              if (promise === pendingPromise) update(finalValue);
            }, error => {
              if (promise === pendingPromise && update(new ErrorWrapper(error)) &&
                  !error.trussExpectedException) throw error;
            });
            pendingPromise = promise;
          } else if (update(newValue)) {
            if (newValue instanceof ErrorWrapper && !newValue.error.trussExpectedException) {
              throw newValue.error;
            }
          }
        }, {immediate: true});  // use immediate:true since watcher will run computeValue anyway
        // Hack to change order of computed property watchers.  By flipping their ids to be negative,
        // we ensure that they will settle before all other watchers, and also that children
        // properties will settle before their parents since values are often aggregated upwards.
        const watcher = ___default.default.last(this._vue._watchers || this._vue._scope.effects);
        watcher.id = -watcher.id;

        function update(newValue) {
          const startTime = performance.now();
          if (newValue instanceof FrozenWrapper) {
            newValue = newValue.value;
            unwatch();
            object.$off('hook:destroyed', unwatch);
          }
          if (newValue === LAST_COMPUTED_VALUE || isTrussEqual(value, newValue)) return;
          // console.log('updating', object.$key, prop.fullName, 'from', value, 'to', newValue);
          writeAllowed = true;
          object[prop.name] = newValue;
          writeAllowed = false;
          // Freeze the computed value so it can't be accidentally modified by a third party.  Ideally
          // we'd freeze it before setting it so that Vue wouldn't instrument the object recursively
          // (since it can't change anyway), but we actually need the instrumentation in case a client
          // tries to access an inexistent property off a computed pointer to an unfrozen value (e.g.,
          // a $truss-ified object).  When instrumented, Vue will add a dependency on the unfrozen
          // value in case the property is later added.  If uninstrumented, the dependency won't be
          // added and we won't be notified.  And Vue only instruments extensible objects...
          freeze(newValue);
          propertyStats.numUpdates += 1;
          propertyStats.updateTime += performance.now() - startTime;
          return true;
        }

        if (unwatchNow) {
          unwatch();
        } else {
          object.$on('hook:destroyed', unwatch);
        }

        object.$off('hook:created', initialize);
      };
      object.$on('hook:created', initialize);

      return {
        enumerable: true, configurable: true,
        get() {
          if (!writeAllowed && value instanceof ErrorWrapper) throw value.error;
          return value;
        },
        set(newValue) {
          if (writeAllowed) {
            value = newValue;
          } else if (prop.set) {
            prop.set.call(this, newValue);
          } else {
            throw new Error(`You cannot set a computed property: ${prop.name}`);
          }
        }
      };
    }

    destroyObject(object) {
      Object.defineProperty(
        object, '$destroyed', {value: true, enumerable: false, configurable: false});
    }

    discardObject(object, onError) {
      if (object.$destroyed) return;
      try {
        this.destroyObject(object);
      } catch (error) {
        onError(error);
      }
      // An incomplete model may lack the properties required by its lifecycle methods. Run its
      // registered cleanup callbacks even if one of them fails.
      emitEvent(object, 'hook:destroyed', [], onError);
    }

    emitLifecycleHook(object, hook) {
      if (___default.default.isFunction(object[hook])) object[hook]();
      object.$emit(`hook:${hook}`);
    }

    isPlaceholder(path) {
      const mount = this._getMount(path);
      return mount && mount.placeholder;
    }

    isLocal(path, value) {
      const mount = this._getMount(path, false, mount => mount.local);
      if (mount && mount.local) return true;
      if (this._hasLocalProperties(mount, value)) {
        throw new Error('Write on a mix of local and remote tree paths.');
      }
      return false;
    }

    _hasLocalProperties(mount, value) {
      if (!mount) return false;
      if (mount.local) return true;
      if (!mount.localDescendants || !___default.default.isObject(value)) return false;
      for (const key in value) {
        const local =
          this._hasLocalProperties(mount.children[escapeKey(key)] || mount.children.$, value[key]);
        if (local) return true;
      }
      return false;
    }

    forEachPlaceholderChild(path, iteratee) {
      const mount = this._getMount(path);
      ___default.default.forEach(mount && mount.children, child => {
        if (child.placeholder) iteratee(child);
      });
    }

    checkVueObject(object, path, checkedObjects) {
      const top = !checkedObjects;
      if (top) checkedObjects = new Set();
      const objectPropertyValues = new Map();
      const mount = this._findMount(candidate => candidate.Class === object.constructor);
      const targetProperties = ___default.default(object)
        .thru(Object.getOwnPropertyNames)
        .reject(key =>
          RESERVED_VALUE_PROPERTY_NAMES[key] || Object.hasOwn(Value.prototype, key) ||
          /^\$_/.test(key)
        )
        .reject(key => mount && mount.matcher && ___default.default.includes(mount.matcher.variables, key))
        .map(key => {
          let value;
          try {
            value = object[key];
            // Ignore builtin object types.
            if (value instanceof RegExp) return;
          } catch {
            // Ignore any values that hold exceptions, or otherwise throw on access -- we won't be
            // able to check them anyway.
            return;
          }
          const descriptor = Object.getOwnPropertyDescriptor(object, key);
          const computed =
            !descriptor.enumerable && descriptor.set && !Object.hasOwn(object, '$_' + key);
          return {key, value, descriptor, computed};
        })
        .compact()
        .value();

      for (const {key, value, descriptor, computed} of targetProperties) {
        if (!(___default.default.isArray(object) && (/^\d+$/.test(key) || key === 'length'))) {
          if ('value' in descriptor || !descriptor.get) {
            throw new Error(
              `Value at ${path}, contained in a Firetruss object, has a rogue property: ${key}`);
          }
          if (object.$truss && descriptor.enumerable) {
            try {
              object[key] = value;
              throw new Error(
                `Firetruss object at ${path} has an enumerable non-Firebase property: ${key}`);
            } catch (e) {
              if (e.trussCode !== 'firebase_overwrite') throw e;
            }
          }
        }
        if (___default.default.isObject(value)) {
          if (!checkedObjects.has(value) && !Object.isSealed(value) &&
              !(___default.default.isFunction(value) || ___default.default.isElement(value) || value instanceof Promise)) {
            checkedObjects.add(value);
            this.checkVueObject(value, joinPath(path, escapeKey(key)), checkedObjects);
          }
          if (!computed && !value.$truss) objectPropertyValues.set(value, key);
        }
      }

      for (const {key, value, computed} of targetProperties) {
        if (computed && ___default.default.isObject(value) && !value.$truss) {
          const otherKey = objectPropertyValues.get(value);
          if (otherKey) {
            throw new Error(
              `Firetruss object at ${path} has properties ${key} ` +
              `and ${otherKey} with an aliased value`);
          }
        }
      }
    }
  }


  function computeValue(prop, propertyStats) {
    /* eslint-disable no-invalid-this */
    if (this.$destroyed) return;
    // Touch this object, since a failed access to a missing property doesn't get captured as a
    // dependency.
    this.$$touchThis();

    const oldPropertyFrozen = currentPropertyFrozen;
    currentPropertyFrozen = false;
    const startTime = performance.now();
    let value;
    try {
      try {
        value = prop.get.call(this);
      } catch (e) {
        value = new ErrorWrapper(e);
      } finally {
        propertyStats.computeTime += performance.now() - startTime;
        propertyStats.numRecomputes += 1;
      }
      if (currentPropertyFrozen) value = new FrozenWrapper(value);
      return value;
    } finally {
      currentPropertyFrozen = oldPropertyFrozen;
    }
    /* eslint-enable no-invalid-this */
  }

  function wrapConnections(object, connections) {
    if (!connections || connections instanceof Handle) return connections;
    if (___default.default.isFunction(connections)) {
      const fn = function() {
        /* eslint-disable no-invalid-this */
        object.$$touchThis();
        return wrapConnections(object, connections.call(this));
        /* eslint-enable no-invalid-this */
      };
      return fn;
    }
    return ___default.default.mapValues(connections, descriptor => wrapConnections(object, descriptor));
  }

  function freeze(object) {
    if (___default.default.isNil(object) || !___default.default.isObject(object) || Object.isFrozen(object) || object.$truss) {
      return object;
    }
    object = Object.freeze(object);
    if (___default.default.isArray(object)) return ___default.default.map(object, value => freeze(value));
    return ___default.default.mapValues(object, value => freeze(value));
  }

  class QueryHandler {
    constructor(coupler, query) {
      this._coupler = coupler;
      this._query = query;
      this._listeners = [];
      this._keys = [];
      this._coupler._url.pathname = encodeURI(query.path);
      this._url = this._coupler._url.toString();
      this._segments = splitPath(query.path, true);
      this._listening = false;
      this.ready = false;
    }

    attach(operation, keysCallback) {
      this._listen();
      this._listeners.push({operation, keysCallback});
      if (this.ready) {
        this._coupler._dispatcher.markReady(operation);
        if (keysCallback) keysCallback(this._keys);
      }
    }

    detach(operation) {
      const k = ___default.default.findIndex(this._listeners, {operation});
      if (k >= 0) this._listeners.splice(k, 1);
      return this._listeners.length;
    }

    _listen() {
      if (this._listening) return;
      this._coupler._bridge.on(
        this._query.toString(), this._url, this._query.constraints, 'value',
        this._handleSnapshot, this._handleError, this, {sync: true});
      this._listening = true;
    }

    destroy() {
      this._coupler._bridge.off(
        this._query.toString(), this._url, this._query.constraints, 'value', this._handleSnapshot,
        this);
      this._listening = false;
      this.ready = false;
      for (const key of this._keys) {
        this._coupler._decoupleSegments(this._segments.concat(key));
      }
    }

    _handleSnapshot(snap) {
      this._coupler._queueSnapshotCallback(() => {
        // Order is important here: first couple any new subpaths so _handleSnapshot will update the
        // tree, then tell the client to update its keys, pulling values from the tree.
        if (!this._listeners.length || !this._listening) return;
        const updatedKeys = this._updateKeysAndApplySnapshot(snap);
        if (!this.ready) {
          this.ready = true;
          for (const listener of this._listeners) {
            this._coupler._dispatcher.markReady(listener.operation);
          }
        }
        if (updatedKeys) {
          for (const listener of this._listeners) {
            if (listener.keysCallback) listener.keysCallback(updatedKeys);
          }
        }
      });
    }

    _updateKeysAndApplySnapshot(snap) {
      let updatedKeys;
      if (snap.path === this._query.path) {
        updatedKeys = ___default.default.keys(snap.value);
        updatedKeys.sort();
        if (___default.default.isEqual(this._keys, updatedKeys)) {
          updatedKeys = null;
        } else {
          for (const key of ___default.default.difference(updatedKeys, this._keys)) {
            this._coupler._coupleSegments(this._segments.concat(key));
          }
          for (const key of ___default.default.difference(this._keys, updatedKeys)) {
            // Decoupling a segment will prune the tree at that location if there are no other
            // listeners.
            this._coupler._decoupleSegments(this._segments.concat(key));
          }
          this._keys = updatedKeys;
        }
        // The snapshot may be partial, so create synthetic snapshots for subpaths and apply those to
        // update / insert values.  (Deleted ones got pruned above.)
        if (snap.exists) {
          const rootValue = snap.value;
          const rootPath = snap.path;
          for (const key of this._keys) {
            snap._path = rootPath + '/' + key;
            snap._key = undefined;
            snap._value = rootValue[key];
            this._coupler._applySnapshot(snap);
          }
          // Restore original properties, just in case.
          snap._path = rootPath;
          snap._key = undefined;
          snap._value = rootValue;
        }
      } else if (snap.path.replace(/\/[^/]+/, '') === this._query.path) {
        const hasKey = ___default.default.includes(this._keys, snap.key);
        if (snap.value) {
          if (!hasKey) {
            this._coupler._coupleSegments(this._segments.concat(snap.key));
            this._keys.push(snap.key);
            this._keys.sort();
            updatedKeys = this._keys;
          }
        } else if (hasKey) {
          this._coupler._decoupleSegments(this._segments.concat(snap.key));
          ___default.default.pull(this._keys, snap.key);
          this._keys.sort();
          updatedKeys = this._keys;
        }
        // A snapshot under the query's level is guaranteed to be a full snapshot, so we can apply it
        // directly.
        this._coupler._applySnapshot(snap);
      }
      return updatedKeys;
    }

    _handleError(error) {
      if (!this._listeners.length || !this._listening) return;
      this._listening = false;
      this.ready = false;
      for (const key of this._keys) this._coupler._decoupleSegments(this._segments.concat(key));
      this._keys = [];
      Promise.all(___default.default.map(this._listeners, listener => {
        this._coupler._dispatcher.clearReady(listener.operation);
        return this._coupler._dispatcher.retry(listener.operation, error).catch(e => {
          listener.operation._disconnect(e);
          return false;
        });
      })).then(results => {
        if (___default.default.some(results)) {
          if (this._listeners.length) this._listen();
        } else {
          for (const listener of this._listeners) listener.operation._disconnect(error);
        }
      });
    }
  }


  class Node {
    constructor(coupler, path, parent) {
      this._coupler = coupler;
      this.path = path;
      this.parent = parent;
      this._coupler._url.pathname = encodeURI(path);
      this.url = this._coupler._url.toString();
      this.operations = [];
      this.queryCount = 0;
      this.listening = false;
      this.ready = false;
      this.children = {};
    }

    get active() {
      return this.count || this.queryCount;
    }

    get count() {
      return this.operations.length;
    }

    listen(skip) {
      if (!skip && this.count) {
        if (this.listening) return;
        ___default.default.forEach(this.operations, op => {this._coupler._dispatcher.clearReady(op);});
        this._coupler._bridge.on(
          this.url, this.url, null, 'value', this._handleSnapshot, this._handleError, this,
          {sync: true});
        this.listening = true;
      } else {
        ___default.default.forEach(this.children, child => {child.listen();});
      }
    }

    unlisten(skip) {
      if (!skip && this.listening) {
        this._coupler._bridge.off(this.url, this.url, null, 'value', this._handleSnapshot, this);
        this.listening = false;
        this._forAllDescendants(node => {
          if (node.listening) return false;
          if (node.ready) {
            node.ready = false;
          }
        });
      } else {
        ___default.default.forEach(this.children, child => {child.unlisten();});
      }
    }

    _handleSnapshot(snap) {
      this._coupler._queueSnapshotCallback(() => {
        if (!this.listening || !this._coupler.isTrunkCoupled(snap.path)) return;
        this._coupler._applySnapshot(snap);
        if (!this.ready && snap.path === this.path) {
          this.ready = true;
          this.unlisten(true);
          this._forAllDescendants(node => {
            for (const op of node.operations) this._coupler._dispatcher.markReady(op);
          });
        }
      });
    }

    _handleError(error) {
      if (!this.count || !this.listening) return;
      this.listening = false;
      this._forAllDescendants(node => {
        if (node.listening) return false;
        if (node.ready) {
          node.ready = false;
        }
        for (const op of node.operations) this._coupler._dispatcher.clearReady(op);
      });
      // Immediately prune all data below this node. We don't want to decouple it since the operation
      // may want to retry. We also don't want to look for other coupled paths below (that may not be
      // subject to the permission denied error) since they're not listening and the data would get
      // stale. If this node doesn't retry and gets decoupled we'll automatically start listening on
      // descendants and (try to) refill the subtrees.
      this._coupler._prunePath(this.path);
      return Promise.all(___default.default.map(this.operations, op => {
        return this._coupler._dispatcher.retry(op, error).catch(e => {
          op._disconnect(e);
          return false;
        });
      })).then(results => {
        if (___default.default.some(results)) {
          if (this.count) this.listen();
        } else {
          for (const op of this.operations) op._disconnect(error);
          // Pulling all the operations will automatically get us listening on descendants.
        }
      });
    }

    _forAllDescendants(iteratee) {
      if (iteratee(this) === false) return;
      ___default.default.forEach(this.children, child => child._forAllDescendants(iteratee));
    }

    collectCoupledDescendantPaths(paths) {
      if (!paths) paths = {};
      paths[this.path] = this.active;
      if (!this.active) {
        ___default.default.forEach(this.children, child => {child.collectCoupledDescendantPaths(paths);});
      }
      return paths;
    }
  }


  class Coupler {
    constructor(rootUrl, bridge, dispatcher, applySnapshot, prunePath) {
      this._url = new URL(rootUrl);
      this._bridge = bridge;
      this._dispatcher = dispatcher;
      this._applySnapshot = applySnapshot;
      this._pendingSnapshotCallbacks = [];
      this._throttled = {processPendingSnapshots: this._processPendingSnapshots};
      this._prunePath = prunePath;
      this._vue = new Vue__default.default({data: {root: undefined, queryHandlers: {}}});
      // Prevent Vue from instrumenting rendering since there's actually nothing to render, and the
      // warnings cause false positives from Lodash primitives when running tests.
      this._vue._renderProxy = this._vue;
      this._nodeIndex = Object.create(null);
      Object.freeze(this);
      // Set root node after freezing Coupler, otherwise it gets vue-ified too.
      this._vue.$data.root = new Node(this, '/');
      this._nodeIndex['/'] = this._root;
    }

    get _root() {
      return this._vue.$data.root;
    }

    get _queryHandlers() {
      return this._vue.$data.queryHandlers;
    }

    destroy() {
      ___default.default.forEach(this._queryHandlers, queryHandler => {queryHandler.destroy();});
      this._root.unlisten();
      this._vue.$destroy();
    }

    couple(path, operation) {
      return this._coupleSegments(splitPath(path, true), operation);
    }

    _coupleSegments(segments, operation) {
      let node;
      let superseded = !operation;
      let ready = false;
      for (const segment of segments) {
        let child = segment ? node.children && node.children[segment] : this._root;
        if (!child) {
          child = new Node(this, `${node.path === '/' ? '' : node.path}/${segment}`, node);
          Vue__default.default.set(node.children, segment, child);
          this._nodeIndex[child.path] = child;
        }
        superseded = superseded || child.listening;
        ready = ready || child.ready;
        node = child;
      }
      if (operation) {
        node.operations.push(operation);
      } else {
        node.queryCount++;
      }
      if (superseded) {
        if (operation && ready) this._dispatcher.markReady(operation);
      } else {
        node.listen();  // node will call unlisten() on descendants when ready
      }
    }

    decouple(path, operation) {
      return this._decoupleSegments(splitPath(path, true), operation);
    }

    _decoupleSegments(segments, operation) {
      const ancestors = [];
      let node;
      for (const segment of segments) {
        node = segment ? node.children && node.children[segment] : this._root;
        if (!node) break;
        ancestors.push(node);
      }
      if (!node || !(operation ? node.count : node.queryCount)) {
        throw new Error(`Path not coupled: ${segments.join('/') || '/'}`);
      }
      if (operation) {
        ___default.default.pull(node.operations, operation);
      } else {
        node.queryCount--;
      }
      if (operation && !node.count) {
        // Ideally, we wouldn't resync the full values here since we probably already have the current
        // value for all children.  But making sure that's true is tricky in an async system (what if
        // the node's value changes and the update crosses the 'off' call in transit?) and this
        // situation should be sufficiently rare that the optimization is probably not worth it right
        // now.
        node.listen();
        if (node.listening) node.unlisten();
      }
      if (!node.active) {
        for (let i = ancestors.length - 1; i > 0; i--) {
          node = ancestors[i];
          if (node === this._root || node.active || !___default.default.isEmpty(node.children)) break;
          Vue__default.default.delete(ancestors[i - 1].children, segments[i]);
          node.ready = undefined;
          delete this._nodeIndex[node.path];
        }
        const path = segments.join('/') || '/';
        this._prunePath(path, this.findCoupledDescendantPaths(path));
      }
    }

    subscribe(query, operation, keysCallback) {
      let queryHandler = this._queryHandlers[query.toString()];
      if (!queryHandler) {
        queryHandler = new QueryHandler(this, query);
        Vue__default.default.set(this._queryHandlers, query.toString(), queryHandler);
      }
      queryHandler.attach(operation, keysCallback);
    }

    unsubscribe(query, operation) {
      const queryHandler = this._queryHandlers[query.toString()];
      if (queryHandler && !queryHandler.detach(operation)) {
        queryHandler.destroy();
        Vue__default.default.delete(this._queryHandlers, query.toString());
      }
    }

    // Return whether the node at path or any ancestors are coupled.
    isTrunkCoupled(path) {
      const segments = splitPath(path, true);
      let node;
      for (const segment of segments) {
        node = segment ? node.children && node.children[segment] : this._root;
        if (!node) return false;
        if (node.active) return true;
      }
      return false;
    }

    findCoupledDescendantPaths(path) {
      let node;
      for (const segment of splitPath(path, true)) {
        node = segment ? node.children && node.children[segment] : this._root;
        if (node && node.active) return {[path]: node.active};
        if (!node) break;
      }
      return node && node.collectCoupledDescendantPaths();
    }

    isSubtreeReady(path) {
      let node, childSegment;
      function extractChildSegment(match) {
        childSegment = match.slice(1);
        return '';
      }
      while (!(node = this._nodeIndex[path])) {
        path = path.replace(/\/[^/]*$/, extractChildSegment) || '/';
      }
      if (childSegment) void node.children;  // state an interest in the closest ancestor's children
      while (node) {
        if (node.ready) return true;
        node = node.parent;
      }
      return false;
    }

    isQueryReady(query) {
      const queryHandler = this._queryHandlers[query.toString()];
      return queryHandler && queryHandler.ready;
    }

    waitForRemoteDataUpdates() {
      if (!this._pendingSnapshotCallbacks.length) return;
      return new Promise(resolve => {
        this._pendingSnapshotCallbacks.push(resolve);
      });
    }

    _queueSnapshotCallback(callback) {
      this._pendingSnapshotCallbacks.push(callback);
      this._throttled.processPendingSnapshots.call(this);
    }

    _processPendingSnapshots() {
      let processed = 0;
      try {
        while (processed < this._pendingSnapshotCallbacks.length) {
          const callback = this._pendingSnapshotCallbacks[processed++];
          callback();
        }
      } finally {
        // A failed snapshot must not run again ahead of later updates.
        this._pendingSnapshotCallbacks.splice(0, processed);
      }
    }

    throttleSnapshots(delay) {
      if (delay) {
        this._throttled.processPendingSnapshots =
          ___default.default.debounce(___default.default.throttle(this._processPendingSnapshots, delay));
      } else {
        this._throttled.processPendingSnapshots = this._processPendingSnapshots;
      }
    }
  }

  class Transaction {
    constructor(ref) {
      this._ref = ref;
      this._outcome = undefined;
      this._values = undefined;
    }

    get currentValue() {return this._ref.value;}
    get outcome() {return this._outcome;}
    get values() {return this._values;}

    _setOutcome(value) {
      if (this._outcome) throw new Error('Transaction already resolved with ' + this._outcome);
      this._outcome = value;
    }

    abort() {
      this._setOutcome('abort');
    }

    cancel() {
      this._setOutcome('cancel');
    }

    set(value) {
      if (value === undefined) throw new Error('Invalid argument: undefined');
      this._setOutcome('set');
      this._values = {'': value};
    }

    update(values) {
      if (values === undefined) throw new Error('Invalid argument: undefined');
      if (___default.default.isEmpty(values)) return this.cancel();
      this._setOutcome('update');
      this._values = values;
    }
  }


  class Tree {
    constructor(truss, rootUrl, bridge, dispatcher) {
      this._truss = truss;
      this._url = new URL(rootUrl);
      this._bridge = bridge;
      this._dispatcher = dispatcher;
      this._firebasePropertyEditAllowed = false;
      this._writeSerial = 0;
      this._localWrites = {};
      this._localWriteTimestamp = null;
      this._initialized = false;
      this._vue = new Vue__default.default({data: {$root: undefined}});
      this._modeler = new Modeler(this._vue, truss.constructor.VERSION === 'dev');
      this._coupler = new Coupler(
        rootUrl, bridge, dispatcher, this._integrateSnapshot.bind(this), this._prune.bind(this));
      Object.seal(this);
      // Call this.init(classes) to complete initialization; we need two phases so that truss can bind
      // the tree into its own accessors prior to defining computed functions, which may try to
      // access the tree root via truss.
    }

    get root() {
      if (!this._vue.$data.$root) {
        this._vue.$data.$root = this._createObject('/');
        this._fixObject(this._vue.$data.$root);
        this._completeCreateObject(this._vue.$data.$root);
      }
      return this._vue.$data.$root;
    }

    get truss() {
      return this._truss;
    }

    init(classes) {
      if (this._initialized) {
        throw new Error('Data objects already created, too late to mount classes');
      }
      this._initialized = true;
      this._modeler.init(classes, !this._vue.$data.$root);
      this._plantModels(attachments => {
        this._plantPlaceholders(this.root, '/', undefined, attachments);
      });
    }

    destroy() {
      this._coupler.destroy();
      if (this._modeler) this._modeler.destroy();
      this._vue.$destroy();
    }

    connectReference(ref, method) {
      this._checkHandle(ref);
      const operation = this._dispatcher.createOperation('read', method, ref);
      operation._disconnect = this._disconnectReference.bind(this, ref, operation, undefined);
      this._dispatcher.begin(operation).then(() => {
        if (operation.running && !operation._disconnected) {
          this._coupler.couple(ref.path, operation);
          operation._coupled = true;
        }
      }).catch(___default.default.noop);  // ignore exception, let onFailure handlers deal with it
      return operation._disconnect;
    }

    _disconnectReference(ref, operation, unwatch, error) {
      if (operation._disconnected) return;
      operation._disconnected = true;
      if (unwatch) unwatch();
      if (operation._coupled) {
        this._coupler.decouple(ref.path, operation);  // will call back to _prune if necessary
        operation._coupled = false;
      }
      this._dispatcher.end(operation, error).catch(___default.default.noop);
    }

    isReferenceReady(ref) {
      this._checkHandle(ref);
      return this._coupler.isSubtreeReady(ref.path);
    }

    connectQuery(query, keysCallback, method) {
      this._checkHandle(query);
      const operation = this._dispatcher.createOperation('read', method, query);
      operation._disconnect = this._disconnectQuery.bind(this, query, operation);
      this._dispatcher.begin(operation).then(() => {
        if (operation.running && !operation._disconnected) {
          this._coupler.subscribe(query, operation, keysCallback);
          operation._coupled = true;
        }
      }).catch(___default.default.noop);  // ignore exception, let onFailure handlers deal with it
      return operation._disconnect;
    }

    _disconnectQuery(query, operation, error) {
      if (operation._disconnected) return;
      operation._disconnected = true;
      if (operation._coupled) {
        this._coupler.unsubscribe(query, operation);  // will call back to _prune if necessary
        operation._coupled = false;
      }
      this._dispatcher.end(operation, error).catch(___default.default.noop);
    }

    isQueryReady(query) {
      return this._coupler.isQueryReady(query);
    }

    _checkHandle(handle) {
      if (!handle.belongsTo(this._truss)) {
        throw new Error('Reference belongs to another Truss instance');
      }
    }

    throttleRemoteDataUpdates(delay) {
      this._coupler.throttleSnapshots(delay);
    }

    waitForRemoteDataUpdates() {
      return this._coupler.waitForRemoteDataUpdates();
    }

    update(ref, method, values) {
      values = ___default.default.mapValues(values, value => escapeKeys(value));
      const numValues = ___default.default.size(values);
      if (!numValues) return Promise.resolve();
      if (method === 'update' || method === 'override') {
        checkUpdateHasOnlyDescendantsWithNoOverlap(ref.path, values);
      }
      if (this._applyLocalWrite(values, method === 'override')) return Promise.resolve();
      const pathPrefix = extractCommonPathPrefix(values);
      relativizePaths(pathPrefix, values);
      if (pathPrefix !== ref.path) ref = new Reference(ref._tree, pathPrefix, ref._annotations);
      this._url.pathname = encodeURI(pathPrefix);
      const url = this._url.toString();
      const writeSerial = this._writeSerial;
      const set = numValues === 1;
      const operand = set ? values[''] : values;
      return this._dispatcher.execute('write', set ? 'set' : 'update', ref, operand, () => {
        const promise = this._bridge[set ? 'set' : 'update'](url, operand, writeSerial);
        return promise.catch(e => {
          if (!e.immediateFailure) return Promise.reject(e);
          return promiseFinally(this._repair(ref, values), () => Promise.reject(e));
        });
      });
    }

    commit(ref, updateFunction) {
      let tries = 0, sameValueCount = 0;
      const attemptCounts = {};
      updateFunction = wrapPromiseCallback(updateFunction);

      const attemptTransaction = counter => {
        if (tries++ >= 25) {
          const error = new Error('Transaction needed too many retries, giving up');
          try {
            ___default.default.assign(error, {attemptCounts, sameValueCount});
          } catch {
            // ignore
          }
          return Promise.reject(error);
        }
        counter = counter || 'initial';
        attemptCounts[counter] = (attemptCounts[counter] || 0) + 1;
        const txn = new Transaction(ref);
        let oldValue;
        // Ensure that Vue's watcher queue gets emptied and computed properties are up to date before
        // running the updateFunction.
        return Vue__default.default.nextTick().then(() => {
          const newOldValue = toFirebaseJson(txn.currentValue);
          if (___default.default.isEqual(newOldValue, oldValue)) sameValueCount += 1;
          oldValue = newOldValue;
          return updateFunction(txn);
        }).then(() => {
          if (!___default.default.isEqual(oldValue, toFirebaseJson(txn.currentValue))) {
            return attemptTransaction('changed');
          }
          if (txn.outcome === 'abort') return txn;  // early return to save time
          const values = ___default.default.mapValues(txn.values, value => escapeKeys(value));
          switch (txn.outcome) {
            case 'cancel':
              break;
            case 'set':
              if (this._applyLocalWrite({[ref.path]: values['']})) return Promise.resolve();
              break;
            case 'update':
              checkUpdateHasOnlyDescendantsWithNoOverlap(ref.path, values);
              if (this._applyLocalWrite(values)) return Promise.resolve();
              relativizePaths(ref.path, values);
              break;
            default:
              throw new Error('Invalid transaction outcome: ' + (txn.outcome || 'none'));
          }
          this._url.pathname = encodeURI(ref.path);
          return this._bridge.transaction(
            this._url.toString(), oldValue, values, this._writeSerial
          ).then(result => {
            ___default.default.forEach(result.snapshots, snapshot => this._integrateSnapshot(snapshot));
            return result.committed ? txn : attemptTransaction('stale');
          }, e => {
            if (e.immediateFailure && (txn.outcome === 'set' || txn.outcome === 'update')) {
              return promiseFinally(this._repair(ref, values), () => Promise.reject(e));
            }
            return Promise.reject(e);
          });
        });
      };

      return this._truss.peek(ref, () => {
        return this._dispatcher.execute('write', 'commit', ref, undefined, attemptTransaction);
      });
    }

    _repair(ref, values) {
      // If a write fails early -- that is, before it gets applied to the Firebase client's local
      // tree -- then we need to repair our own local tree manually since Firebase won't send events
      // to unwind the change.  This should be very rare since it's always due to a developer mistake
      // so we don't need to be particularly efficient.
      const basePath = ref.path;
      const paths = ___default.default(values).keys().flatMap(key => {
        let path = basePath;
        if (key) path = joinPath(path, key);
        return ___default.default.keys(this._coupler.findCoupledDescendantPaths(path));
      }).value();
      return Promise.all(___default.default.map(paths, path => {
        this._url.pathname = encodeURI(path);
        return this._bridge.once(this._url.toString()).then(snap => {
          this._integrateSnapshot(snap);
        });
      }));
    }

    _applyLocalWrite(values, override) {
      // TODO: correctly apply local writes that impact queries.  Currently, a local write will update
      // any objects currently selected by a query, but won't add or remove results.
      const writeSerial = ++this._writeSerial;
      this._localWriteTimestamp = this._truss.now;
      let numLocal = 0;
      this._plantModels((attachments, rememberWrite) => {
        ___default.default.forEach(values, (value, path) => {
          const local = this._modeler.isLocal(path, value);
          if (local) numLocal++;
          const coupledDescendantPaths =
            local ? {[path]: true} : this._coupler.findCoupledDescendantPaths(path);
          if (___default.default.isEmpty(coupledDescendantPaths)) return;
          const offset = (path === '/' ? 0 : path.length) + 1;
          for (const descendantPath in coupledDescendantPaths) {
            const subPath = descendantPath.slice(offset);
            let subValue = value;
            if (subPath && value !== null && value !== undefined) {
              for (const segment of splitPath(subPath)) {
                subValue = subValue.$data[segment];
                if (subValue === undefined) break;
              }
            }
            if (___default.default.isNil(subValue)) {
              this._prune(descendantPath);
            } else {
              const key = ___default.default.last(splitPath(descendantPath));
              this._plantValue(
                descendantPath, key, subValue, this._scaffoldAncestors(
                  descendantPath, false, attachments), false, override, local, attachments);
            }
            if (!override && !local) rememberWrite(descendantPath, writeSerial);
          }
        });
        if (numLocal && numLocal < ___default.default.size(values)) {
          throw new Error('Write on a mix of local and remote tree paths.');
        }
      });
      return override || !!numLocal;
    }

    /**
     * Creates a Truss object and sets all its basic properties: path segment variables, user-defined
     * properties, and computed properties.  The latter two will be enumerable so that Vue will pick
     * them up and make the reactive, so you should call _completeCreateObject once it's done so and
     * before any Firebase properties are added.
     */
    _createObject(path, parent) {
      if (!this._initialized && path !== '/') this.init();
      const properties = {
        // We want Vue to wrap this; we'll make it non-enumerable in _fixObject.
        $parent: {value: parent, configurable: true, enumerable: true},
        $path: {value: path}
      };
      if (path === '/') properties.$truss = {value: this._truss};

      const object = this._modeler.createObject(path, properties);
      try {
        this._modeler.emitLifecycleHook(object, 'beforeCreate');
        this._defineObjectProperties(object, properties);
        return object;
      } catch (error) {
        this._modeler.discardObject(object, cleanupError => recordCleanupError(error, cleanupError));
        throw error;
      }
    }

    _defineObjectProperties(object, properties) {
      const observer = object.__ob__;
      Object.defineProperties(object, properties);
      if (!observer) return;

      let addedReactiveProperties = false;
      for (const key of ___default.default.keys(properties)) {
        const descriptor = Object.getOwnPropertyDescriptor(object, key);
        if (!descriptor.configurable || !descriptor.enumerable) continue;
        Vue__default.default.util.defineReactive(object, key);
        addedReactiveProperties = true;
      }
      if (addedReactiveProperties) observer.dep.notify();
    }

    // To be called on the result of _createObject after it's been inserted into the _vue hierarchy
    // and Vue has had a chance to initialize it.
    _fixObject(object) {
      for (const name of Object.getOwnPropertyNames(object)) {
        const descriptor = Object.getOwnPropertyDescriptor(object, name);
        if (descriptor.configurable && descriptor.enumerable) {
          descriptor.enumerable = false;
          if (___default.default.startsWith(name, '$')) descriptor.configurable = false;
          Object.defineProperty(object, name, descriptor);
        }
      }
    }

    // To be called on the result of _createObject after _fixObject, and after any additional Firebase
    // properties have been set, to run initializers.
    _completeCreateObject(object) {
      this._modeler.emitLifecycleHook(object, 'created');
    }

    _plantModels(plant) {
      const attachments = [];
      const previousWrites = new Map();
      // Keep earlier models if a later created hook throws.
      let completed = 0;
      try {
        plant(attachments, (path, writeSerial) => {
          const previousWrite = this._localWrites[path];
          if (previousWrite > writeSerial) return;
          if (!previousWrites.has(path)) previousWrites.set(path, {previousWrite, writeSerial});
          this._localWrites[path] = writeSerial;
        });
        for (; completed < attachments.length; completed++) {
          this._completeCreateObject(attachments[completed].model);
        }
      } catch (error) {
        const onCleanupError = cleanupError => recordCleanupError(error, cleanupError);
        // An aborted optimistic write never reaches the worker for acknowledgement.
        for (const [path, {previousWrite, writeSerial}] of previousWrites) {
          if (this._localWrites[path] !== writeSerial) continue;
          if (previousWrite === undefined) delete this._localWrites[path];
          else this._localWrites[path] = previousWrite;
        }
        // Discard children before their parent, including models that never reached created.
        for (let i = attachments.length - 1; i >= completed; i--) {
          const {data, key, descriptor, previousValue, model, placeholderGetter} = attachments[i];
          try {
            // A lifecycle hook can make a nested write to the same slot.
            const binding = Object.getOwnPropertyDescriptor(data, key);
            const currentValue = data[key];
            if (model && currentValue === model ||
                currentValue === null && binding && binding.get === placeholderGetter) {
              if (descriptor) {
                Object.defineProperty(data, key, descriptor);
                this._assignFirebaseProperty(data, key, previousValue);
              } else {
                Vue__default.default.delete(data, key);
              }
            }
          } catch (cleanupError) {
            onCleanupError(cleanupError);
          }
          if (model) this._modeler.discardObject(model, onCleanupError);
        }
        throw error;
      }
    }

    _destroyObject(object) {
      if (!(object && object.$truss) || object.$destroyed) return;
      this._modeler.emitLifecycleHook(object, 'beforeDestroy');
      this._modeler.destroyObject(object);
      // Normally we'd only destroy enumerable children, which are the Firebase properties.  However,
      // clients have the option of creating hidden placeholders, so we need to scan non-enumerable
      // properties as well.  To distinguish such placeholders from the myriad other non-enumerable
      // properties (that lead all over tree, e.g. $parent), we check that the property's parent is
      // ourselves before destroying.
      for (const key of Object.getOwnPropertyNames(object.$data)) {
        const child = object.$data[key];
        if (child && child.$parent === object) this._destroyObject(child);
      }
      this._modeler.emitLifecycleHook(object, 'destroyed');
    }

    _integrateSnapshot(snap) {
      ___default.default.forEach(this._localWrites, (writeSerial, path) => {
        if (snap.writeSerial >= writeSerial) delete this._localWrites[path];
      });
      if (snap.exists) {
        this._plantModels(attachments => {
          const parent = this._scaffoldAncestors(snap.path, true, attachments);
          if (parent) {
            this._plantValue(
              snap.path, snap.key, snap.value, parent, true, false, false, attachments);
          }
        });
      } else {
        this._prune(snap.path, null, true);
      }
    }

    _scaffoldAncestors(path, remoteWrite, attachments) {
      let object;
      const segments = ___default.default.dropRight(splitPath(path, true));
      let ancestorPath = '/';
      for (let i = 0; i < segments.length; i++) {
        const segment = segments[i];
        const key = unescapeKey(segment);
        let child = segment ? object.$data[key] : this.root;
        if (segment) ancestorPath += (ancestorPath === '/' ? '' : '/') + segment;
        if (child) {
          if (remoteWrite && this._localWrites[ancestorPath]) return;
        } else {
          child = this._plantValue(
            ancestorPath, key, {}, object, remoteWrite, false, false, attachments);
          if (!child) return;
        }
        object = child;
      }
      return object;
    }

    _plantValue(path, key, value, parent, remoteWrite, override, local, attachments) {
      if (remoteWrite && ___default.default.isNil(value)) {
        throw new Error(`Snapshot includes invalid value at ${path}: ${value}`);
      }
      if (remoteWrite && this._localWrites[path || '/']) return;
      if (___default.default.isEqual(value, SERVER_TIMESTAMP)) value = this._localWriteTimestamp;
      let object = parent.$data[key];
      if (!___default.default.isArray(value) && !(local ? ___default.default.isPlainObject(value) : ___default.default.isObject(value))) {
        this._destroyObject(object);
        if (!local && ___default.default.isNil(value)) {
          this._deleteFirebaseProperty(parent, key);
        } else {
          this._setFirebaseProperty(parent, key, value);
        }
        return;
      }
      let objectCreated = false;
      if (!___default.default.isObject(object)) {
        // Need to pre-set the property, so that if the child object attempts to watch any of its own
        // properties while being created the $$touchThis method has something to add a dependency on
        // as the object's own properties won't be made reactive until *after* it's been created.
        const data = parent.$data;
        const descriptor = Object.getOwnPropertyDescriptor(data, key);
        const attachment = {
          data, key, descriptor, previousValue: object, model: undefined, placeholderGetter: undefined
        };
        attachments.push(attachment);
        try {
          this._setFirebaseProperty(parent, key, null);
        } finally {
          const binding = Object.getOwnPropertyDescriptor(data, key);
          attachment.placeholderGetter = binding && binding.get;
        }
        object = this._createObject(path, parent);
        attachment.model = object;
        this._setFirebaseProperty(parent, key, object, object.$hidden);
        this._fixObject(object);
        objectCreated = true;
      }
      if (override) {
        Object.defineProperty(object, '$overridden', {get: ___default.default.constant(true), configurable: true});
      } else if (object.$overridden) {
        delete object.$overridden;
      }
      // Plant hidden placeholders first, so their computed watchers will have a similar precedence to
      // the parent object, and the parent object's other children will get computed first.  This can
      // optimize updates when parts of a complex model are broken out into hidden sub-models, and
      // shouldn't risk being overwritten by actual Firebase data since that will rarely (never?) be
      // hidden.
      if (objectCreated) this._plantPlaceholders(object, path, true, attachments);
      ___default.default.forEach(value, (item, escapedChildKey) => {
        this._plantValue(
          joinPath(path, escapedChildKey), unescapeKey(escapedChildKey), item, object, remoteWrite,
          override, local, attachments
        );
      });
      if (objectCreated) {
        this._plantPlaceholders(object, path, false, attachments);
      } else {
        ___default.default.forEach(object.$data, (item, childKey) => {
          const escapedChildKey = escapeKey(childKey);
          if (!Object.hasOwn(value, escapedChildKey)) {
            this._prune(joinPath(path, escapedChildKey), null, remoteWrite);
          }
        });
      }
      return object;
    }

    _plantPlaceholders(object, path, hidden, attachments) {
      this._modeler.forEachPlaceholderChild(path, mount => {
        if (hidden !== undefined && hidden !== !!mount.hidden) return;
        const key = unescapeKey(mount.escapedKey);
        if (!Object.hasOwn(object.$data, key)) {
          this._plantValue(
            joinPath(path, mount.escapedKey), key, mount.placeholder, object, false, false, false,
            attachments);
        }
      });
    }

    _prune(path, lockedDescendantPaths, remoteWrite) {
      lockedDescendantPaths = lockedDescendantPaths || {};
      const object = this.getObject(path);
      if (object === undefined) return;
      if (remoteWrite && this._avoidLocalWritePaths(path, lockedDescendantPaths)) return;
      if (!(___default.default.isEmpty(lockedDescendantPaths) && this._pruneAncestors(path, object)) &&
          ___default.default.isObject(object)) {
        // The target object is a placeholder, and all ancestors are placeholders or otherwise needed
        // as well, so we can't delete it.  Instead, dive into its descendants to delete what we can.
        this._pruneDescendants(object, lockedDescendantPaths);
      }
    }

    _avoidLocalWritePaths(path, lockedDescendantPaths) {
      for (const localWritePath in this._localWrites) {
        if (!Object.hasOwn(this._localWrites, localWritePath)) continue;
        if (path === localWritePath || localWritePath === '/' ||
            ___default.default.startsWith(path, localWritePath + '/')) return true;
        if (path === '/' || ___default.default.startsWith(localWritePath, path + '/')) {
          const segments = splitPath(localWritePath, true);
          for (let i = segments.length; i > 0; i--) {
            const subPath = segments.slice(0, i).join('/');
            const active = i === segments.length;
            if (lockedDescendantPaths[subPath] || lockedDescendantPaths[subPath] === active) break;
            lockedDescendantPaths[subPath] = active;
            if (subPath === path) break;
          }
        }
      }
    }

    _pruneAncestors(targetPath, targetObject) {
      // Destroy the child (unless it's a placeholder that's still needed) and any ancestors that
      // are no longer needed to keep this child rooted, and have no other reason to exist.
      let deleted = false;
      let object = targetObject;
      // The target object may be a primitive, in which case it won't have $path, $parent and $key
      // properties.  In that case, use the target path to figure those out instead.  Note that all
      // ancestors of the target object will necessarily not be primitives and will have those
      // properties.
      let targetKey;
      const targetParentPath = targetPath.replace(/\/[^/]+$/, match => {
        targetKey = unescapeKey(match.slice(1));
        return '';
      });
      while (object !== undefined && object !== this.root) {
        const parent =
          object && object.$parent || object === targetObject && this.getObject(targetParentPath);
        if (!this._modeler.isPlaceholder(object && object.$path || targetPath)) {
          const ghostObjects = deleted ? null : [targetObject];
          if (!this._holdsConcreteData(object, ghostObjects)) {
            deleted = true;
            this._deleteFirebaseProperty(
              parent, object && object.$key || object === targetObject && targetKey);
          }
        }
        object = parent;
      }
      return deleted;
    }

    _holdsConcreteData(object, ghostObjects) {
      if (___default.default.isNil(object)) return false;
      if (ghostObjects && ___default.default.includes(ghostObjects, object)) return false;
      if (!___default.default.isObject(object) || !object.$truss) return true;
      return ___default.default.some(object.$data, value => this._holdsConcreteData(value, ghostObjects));
    }

    _pruneDescendants(object, lockedDescendantPaths) {
      if (lockedDescendantPaths[object.$path]) return true;
      if (object.$overridden) delete object.$overridden;
      let coupledDescendantFound = false;
      ___default.default.forEach(object.$data, (value, key) => {
        let shouldDelete = true;
        let valueLocked;
        if (lockedDescendantPaths[joinPath(object.$path, escapeKey(key))]) {
          shouldDelete = false;
          valueLocked = true;
        } else if (!___default.default.isNil(value) && value.$truss) {
          const placeholder = this._modeler.isPlaceholder(value.$path);
          if (placeholder || ___default.default.has(lockedDescendantPaths, value.$path)) {
            valueLocked = this._pruneDescendants(value, lockedDescendantPaths);
            shouldDelete = !placeholder && !valueLocked;
          }
        }
        if (shouldDelete) this._deleteFirebaseProperty(object, key);
        coupledDescendantFound = coupledDescendantFound || valueLocked;
      });
      return coupledDescendantFound;
    }

    getObject(path) {
      const segments = splitPath(path);
      let object;
      for (const segment of segments) {
        object = segment ? object.$data[segment] : this.root;
        if (object === undefined) return;
      }
      return object;
    }

    _getFirebasePropertyDescriptor(object, data, key) {
      const descriptor = Object.getOwnPropertyDescriptor(data, key);
      if (descriptor) {
        if (!descriptor.enumerable) {
          const child = data[key];
          if (!child || child.$parent !== object) {
            throw new Error(
              `Key conflict between Firebase and instance or computed properties at ` +
              `${object.$path}: ${key}`);
          }
        }
        if (!descriptor.get || !descriptor.set) {
          throw new Error(`Unbound property at ${object.$path}: ${key}`);
        }
      } else if (key in data) {
        throw new Error(
          `Key conflict between Firebase and inherited property at ${object.$path}: ${key}`);
      }
      return descriptor;
    }

    _setFirebaseProperty(object, key, value, hidden) {
      const data = Object.hasOwn(object, '$data') ? object.$data : object;
      let descriptor = this._getFirebasePropertyDescriptor(object, data, key);
      if (descriptor) {
        if (hidden) {
          // Redefine property as hidden after it's been created, since we usually don't know whether
          // it should be hidden until too late.  This is a one-way deal -- you can't unhide a
          // property later, but that's fine for our purposes.
          Object.defineProperty(data, key, {
            get: descriptor.get, set: descriptor.set, configurable: true, enumerable: false
          });
        }
        if (data[key] === value) return;
        this._assignFirebaseProperty(data, key, value);
      } else {
        Vue__default.default.set(data, key, value);
        descriptor = Object.getOwnPropertyDescriptor(data, key);
        Object.defineProperty(data, key, {
          get: descriptor.get, set: this._overwriteFirebaseProperty.bind(this, descriptor, key),
          configurable: true, enumerable: !hidden
        });
      }
    }

    _assignFirebaseProperty(data, key, value) {
      const previousEditAllowed = this._firebasePropertyEditAllowed;
      this._firebasePropertyEditAllowed = true;
      try {
        data[key] = value;
      } finally {
        this._firebasePropertyEditAllowed = previousEditAllowed;
      }
    }

    _overwriteFirebaseProperty(descriptor, key, newValue) {
      if (!this._firebasePropertyEditAllowed) {
        const e = new Error(`Firebase data cannot be mutated directly: ${key}`);
        e.trussCode = 'firebase_overwrite';
        throw e;
      }
      descriptor.set.call(this, newValue);
    }

    _deleteFirebaseProperty(object, key) {
      const data = Object.hasOwn(object, '$data') ? object.$data : object;
      // Make sure it's actually a Firebase property.
      this._getFirebasePropertyDescriptor(object, data, key);
      this._destroyObject(data[key]);
      Vue__default.default.delete(data, key);
    }

    checkVueObject(object, path) {
      this._modeler.checkVueObject(object, path);
    }
  }


  function recordCleanupError(error, cleanupError) {
    try {
      error.extra = error.extra || {};
      (error.extra.firetrussCleanupErrors || (error.extra.firetrussCleanupErrors = []))
        .push(cleanupError);
    } catch {
      // A non-extensible error or a primitive must still propagate.
    }
  }

  function checkUpdateHasOnlyDescendantsWithNoOverlap(rootPath, values) {
    // First, check all paths for correctness and absolutize them, since there could be a mix of
    // absolute paths and relative keys.
    ___default.default.forEach(___default.default.keys(values), path => {
      if (path.charAt(0) === '/') {
        if (!(path === rootPath || rootPath === '/' ||
              ___default.default.startsWith(path, rootPath + '/') && path.length > rootPath.length + 1)) {
          throw new Error(`Update item is not a descendant of target ref: ${path}`);
        }
      } else {
        if (___default.default.includes(path, '/')) {
          throw new Error(`Update item deep path must be absolute, taken from a reference: ${path}`);
        }
        const absolutePath = joinPath(rootPath, escapeKey(path));
        if (Object.hasOwn(values, absolutePath)) {
          throw new Error(`Update items overlap: ${path} and ${absolutePath}`);
        }
        values[absolutePath] = values[path];
        delete values[path];
      }
    });
    // Then check for overlaps;
    const allPaths = ___default.default(values).keys().map(path => joinPath(path, '')).sortBy('length').value();
    ___default.default.forEach(values, (value, path) => {
      for (const otherPath of allPaths) {
        if (otherPath.length > path.length) break;
        if (path !== otherPath && ___default.default.startsWith(path, otherPath)) {
          throw new Error(`Update items overlap: ${otherPath} and ${path}`);
        }
      }
    });
  }

  function extractCommonPathPrefix(values) {
    let prefixSegments;
    ___default.default.forEach(values, (value, path) => {
      const segments = path === '/' ? [''] : splitPath(path, true);
      if (prefixSegments) {
        let firstMismatchIndex = 0;
        const maxIndex = Math.min(prefixSegments.length, segments.length);
        while (firstMismatchIndex < maxIndex &&
               prefixSegments[firstMismatchIndex] === segments[firstMismatchIndex]) {
          firstMismatchIndex++;
        }
        prefixSegments = prefixSegments.slice(0, firstMismatchIndex);
        if (!prefixSegments.length) return false;
      } else {
        prefixSegments = segments;
      }
    });
    return prefixSegments.length === 1 ? '/' : prefixSegments.join('/');
  }

  function relativizePaths(rootPath, values) {
    const offset = rootPath === '/' ? 1 : rootPath.length + 1;
    ___default.default.forEach(___default.default.keys(values), path => {
      values[path.slice(offset)] = values[path];
      delete values[path];
    });
  }

  function toFirebaseJson(object) {
    if (!___default.default.isObject(object)) return object;
    const result = {};
    const data = object.$data;
    for (const key in data) {
      if (Object.hasOwn(data, key)) result[escapeKey(key)] = toFirebaseJson(data[key]);
    }
    return result;
  }

  let bridge, logging;
  const workerFunctions = {};
  // This version is filled in by the build, don't reformat the line.
  const VERSION = 'dev';


  class Truss {

    /**
     * Create a new Truss instance, specific to a given datastore.  To avoid confusion there should be
     * exactly one Truss per root datastore URL, so in most code this will be a singleton.
     *
     * @param rootUrl {String} The root URL, https://{project}.firebaseio.com.
     */
    constructor(rootUrl) {
      // TODO: allow rootUrl to be a test database object for testing
      if (!bridge) {
        throw new Error('Truss worker not connected, please call Truss.connectWorker first');
      }
      this._rootUrl = rootUrl.replace(/\/$/, '');
      this._keyGenerator = new KeyGenerator();
      this._dispatcher = new Dispatcher(bridge);
      this._vue = new Vue__default.default();

      bridge.trackServer(this._rootUrl);
      this._tree = new Tree(this, this._rootUrl, bridge, this._dispatcher);
      this._metaTree = new MetaTree(this._rootUrl, this._tree, bridge, this._dispatcher);

      Object.freeze(this);
    }

    get info() {return this._metaTree.root;}
    get store() {return this._tree.root;}

    /**
     * Mount a set of classes against the datastore structure.  Must be called at most once, and
     * cannot be called once any data has been loaded into the tree.
     * @param classes {Array<Function> | Object<Function>} A list of the classes to map onto the
     *    datastore structure.  Each class must have a static $trussMount property that is a
     *    (wildcarded) unescaped datastore path, or an options object
     *    {path: string, placeholder: object}, or an array of either.  If the list is an object then
     *    the keys serve as default option-less $trussMount paths for classes that don't define an
     *    explicit $trussMount.
     */
    mount(classes) {
      this._tree.init(classes);
    }

    destroy() {
      this._vue.$destroy();
      this._tree.destroy();
      this._metaTree.destroy();
    }

    get now() {return Date.now() + this.info.timeOffset;}
    newKey() {return this._keyGenerator.generateUniqueKey(this.now);}

    authenticate(token) {
      return this._metaTree.authenticate(token);
    }

    unauthenticate() {
      return this._metaTree.unauthenticate();
    }

    intercept(actionType, callbacks) {
      return this._dispatcher.intercept(actionType, callbacks);
    }

    // connections are {key: Query | Object | fn() -> (Query | Object)}
    connect(scope, connections) {
      if (!connections) {
        connections = scope;
        scope = undefined;
      }
      if (connections instanceof Handle || ___default.default.isFunction(connections)) connections = {_: connections};
      return new Connector(scope, connections, this._tree, 'connect');
    }

    // target is Reference, Query, or connection Object like above
    peek(target, callback) {
      callback = wrapPromiseCallback(callback || ___default.default.identity);
      let cleanup, cancel;
      const promise = Promise.resolve().then(() => new Promise((resolve, reject) => {
        const scope = {};
        let callbackPromise;

        let connector = new Connector(scope, {result: target}, this._tree, 'peek');

        let unintercept = this.intercept('peek', {onFailure: op => {
          // A failure callback may already be queued when cleanup removes the interceptor.
          if (!connector) return;
          function match(descriptor) {
            if (!descriptor) return;
            if (descriptor instanceof Handle) return op.target.isEqual(descriptor);
            return ___default.default.some(descriptor, value => match(value));
          }
          if (match(connector.at)) {
            reject(op.error);
            cleanup();
          }
        }});

        let unobserve = this.observe(() => connector.ready, ready => {
          if (!ready) return;
          unobserve();
          unobserve = null;
          callbackPromise = promiseFinally(
            callback(scope.result), () => {callbackPromise = null; cleanup();}
          ).then(result => {resolve(result);}, error => {reject(error);});
        });

        cleanup = () => {
          if (unobserve) {unobserve(); unobserve = null;}
          if (unintercept) {unintercept(); unintercept = null;}
          if (connector) {connector.destroy(); connector = null;}
          if (callbackPromise && callbackPromise.cancel) callbackPromise.cancel();
        };

        cancel = () => {
          reject(new Error('Canceled'));
          cleanup();
        };
      }));
      return promiseCancel(promise, cancel);
    }

    observe(subjectFn, callbackFn, options) {
      const usePreciseDefaults = ___default.default.isObject(options && options.precise);
      let numCallbacks = 0;
      let oldValueClone;
      if (usePreciseDefaults) {
        oldValueClone = options.deep ? ___default.default.cloneDeep(options.precise) : ___default.default.clone(options.precise);
      }

      // This needs to be a `let` instead of a `const` to avoid a "Cannot access before
      // initialization" error.
      let unwatch;
      // eslint-disable-next-line prefer-const
      unwatch = this._vue.$watch(subjectFn, (newValue, oldValue) => {
        if (options && options.precise) {
          const newValueClone = usePreciseDefaults ?
            (options.deep ?
              ___default.default.defaultsDeep({}, newValue, options.precise) :
              ___default.default.defaults({}, newValue, options.precise)) :
            (options.deep ? ___default.default.cloneDeep(newValue) : ___default.default.clone(newValue));
          if (___default.default.isEqual(newValueClone, oldValueClone)) return;
          oldValueClone = newValueClone;
        }
        numCallbacks++;
        if (unwatch || options && options.immediate) {
          callbackFn(newValue, oldValue);
        } else {
          // Delay the immediate callback until we've had a chance to return the unwatch function.
          Promise.resolve().then(() => {
            const vm = options && options.vm;
            if (numCallbacks > 1 || (vm && vm.$destroyed)) return;
            callbackFn(newValue, oldValue);
          });
        }
      }, {immediate: true, deep: options && options.deep});

      return unwatch;
    }

    when(expression, options) {
      let cleanup, timeoutHandle;
      let promise = new Promise((resolve, reject) => {
        let unobserve = this.observe(expression, value => {
          if (!value) return;
          // Wait for computed properties to settle and double-check.
          Vue__default.default.nextTick(() => {
            value = expression();
            if (!value) return;
            resolve(value);
            cleanup();
          });
        });
        if (___default.default.has(options, 'timeout')) {
          timeoutHandle = setTimeout(() => {
            timeoutHandle = null;
            reject(new Error(options.timeoutMessage || 'Timeout'));
            cleanup();
          }, options.timeout);
        }
        cleanup = () => {
          if (unobserve) {unobserve(); unobserve = null;}
          if (timeoutHandle) {clearTimeout(timeoutHandle); timeoutHandle = null;}
          reject(new Error('Canceled'));
        };
      });
      promise = promiseCancel(promiseFinally(promise, cleanup), cleanup);
      return promise;
    }

    nextTick() {
      let cleanup;
      let promise = new Promise((resolve, reject) => {
        Vue__default.default.nextTick(resolve);
        cleanup = () => {
          reject(new Error('Canceled'));
        };
      });
      promise = promiseCancel(promise, cleanup);
      return promise;
    }

    throttleRemoteDataUpdates(delay) {
      this._tree.throttleRemoteDataUpdates(delay);
    }

    waitForThrottledRemoteDataUpdates() {
      const promise = this._tree.waitForRemoteDataUpdates();
      return promise ? promise.then(() => this.nextTick()) : Promise.resolve();
    }

    checkObjectsForRogueProperties() {
      this._tree.checkVueObject(this._tree.root, '/');
    }

    static get computedPropertyStats() {
      return stats;
    }

    static async connectWorker(webWorker, config) {
      if (bridge) throw new Error('Worker already connected');
      if (___default.default.isString(webWorker)) {
        const Worker = window.SharedWorker || window.Worker;
        if (!Worker) throw new Error('Browser does not implement Web Workers');
        if (!navigator.locks) throw new Error('Browser does not implement locks');
        webWorker = new Worker(webWorker);
        const random = window.crypto.getRandomValues(new Uint32Array(1))[0];
        webWorker.lockName = `truss_worker_lock_${Date.now()}.${random}`;
        await new Promise((resolve, reject) => {
          navigator.locks.request(webWorker.lockName, () => {
            resolve();
            // eslint-disable-next-line lodash/prefer-noop
            return new Promise(() => {/* release lock only on page exit or crash */});
          }).catch(reject);
        });
      }
      bridge = new Bridge(webWorker);
      if (logging) bridge.enableLogging(logging);
      const {exposedFunctionNames, firebaseSdkVersion} =
        await bridge.init(webWorker.lockName, config);
      Object.defineProperty(Truss, 'FIREBASE_SDK_VERSION', {value: firebaseSdkVersion});
      for (const name of exposedFunctionNames) Truss.preExpose(name);
    }

    static get worker() {return workerFunctions;}

    static preExpose(functionName) {
      const segments = functionName.split('.');
      let obj = Truss.worker;
      for (const segment of segments.slice(0, -1)) {
        if (!Object.hasOwnProperty.call(obj, segment)) obj[segment] = {};
        obj = obj[segment];
      }
      obj[segments[segments.length - 1]] = bridge.bindExposedFunction(functionName);
    }

    static bounceConnection() {return bridge.bounceConnection();}
    static suspend() {return bridge.suspend();}
    static debugPermissionDeniedErrors(simulatedTokenGenerator, maxSimulationDuration, callFilter) {
      return bridge.debugPermissionDeniedErrors(
        simulatedTokenGenerator, maxSimulationDuration, callFilter);
    }

    static escapeKey(key) {return escapeKey(key);}
    static unescapeKey(escapedKey) {return unescapeKey(escapedKey);}

    static enableLogging(fn) {
      logging = fn;
      if (bridge) bridge.enableLogging(fn);
    }

    // Duplicate static constants on instance for convenience.
    get SERVER_TIMESTAMP() {return Truss.SERVER_TIMESTAMP;}
    get VERSION() {return Truss.VERSION;}
    get FIREBASE_SDK_VERSION() {return Truss.FIREBASE_SDK_VERSION;}
  }

  Object.defineProperties(Truss, {
    SERVER_TIMESTAMP: {value: SERVER_TIMESTAMP},
    VERSION: {value: VERSION},
    Model: {value: Object},

    ComponentPlugin: {value: {
      install(Vue2, pluginOptions) {
        if (Vue__default.default !== Vue2) throw new Error('Multiple versions of Vue detected');
        if (!pluginOptions.truss) {
          throw new Error('Need to pass `truss` instance as an option to use the ComponentPlugin');
        }
        const prototypeExtension = {
          $truss: {value: pluginOptions.truss},
          $destroyed: {get() {return this._isBeingDestroyed || this._isDestroyed;}},
          $$touchThis: {value() {if (this.__ob__) this.__ob__.dep.depend();}}
        };
        const conflictingKeys = ___default.default(prototypeExtension).keys()
          .union(___default.default.keys(BaseValue.prototype)).intersection(___default.default.keys(Vue__default.default.prototype)).value();
        if (conflictingKeys.length) {
          throw new Error(
            'Truss extension properties conflict with Vue properties: ' + conflictingKeys.join(', '));
        }
        Object.defineProperties(Vue__default.default.prototype, prototypeExtension);
        copyPrototype(BaseValue, Vue__default.default);
      }
    }}
  });

  return Truss;

}));

//# sourceMappingURL=firetruss.umd.js.map