import _ from 'lodash';
import Vue from 'vue';
import Reference from './Reference.js';


// Thrown by `authenticate()` when a `certify` interceptor rejected the candidate user.  The
// candidate is never published, and the sign-out that clears it out runs before this is raised, so
// a failure of that sign-out takes precedence over this error.
export const AUTH_REJECTED = 'AUTH_REJECTED';


export default class MetaTree {
  constructor(rootUrl, tree, bridge, dispatcher) {
    this._rootUrl = rootUrl;
    this._tree = tree;
    this._dispatcher = dispatcher;
    this._bridge = bridge;
    this._vue = new Vue({data: {$root: {
      connected: undefined, timeOffset: 0, user: undefined, userid: undefined,
      nowAtInterval(intervalMillis) {
        const key = 'now' + intervalMillis;
        if (!Object.hasOwn(this, key)) {
          const update = () => {
            Vue.set(this, key, Date.now() + this.timeOffset);
          };
          update();
          setInterval(update, intervalMillis);
        }
        return this[key];
      }
    }}});

    this._auth = {
      // Set once the app has issued an auth call of its own, so that the bridge's initial auth
      // change callback can be ignored if a client call has already superseded it.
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
      // certifications the worker attributes to that request. A background failure cannot fail
      // the call or wedge the certifications behind it.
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
        requestId => token ?
          this._bridge.authWithCustomToken(this._rootUrl, token, requestId) :
          this._bridge.authAnonymously(this._rootUrl, requestId)
      )
    ));
  }

  unauthenticate() {
    return this._runAuthCall(
      collect => this._signOut(
        collect, user => this._enqueueCertification(() => this._certify(user), _.noop)));
  }

  // Serialize this client's auth calls through their interceptors and certifications. The worker
  // identifies callbacks from each request and sends them before its response. A certify
  // interceptor rejects its user by returning false. Nested auth calls would wait on themselves.
  _runAuthCall(run) {
    this._auth.callIssued = true;
    const previousCall = this._auth.callPromise;
    const result = previousCall.catch(_.noop).then(() => this._startAuthCall(run));
    // Keep the queue moving even if this call fails, so one rejection can't wedge the calls behind
    // it.  The caller still sees the rejection through `result`.
    this._auth.callPromise = result.catch(_.noop);
    return result;
  }

  // Runs one call once it owns the queue.  Any certifications still in flight belong to whoever
  // came before, so they're drained to a standstill before this call runs:  resetting the chain
  // would orphan them, letting a stale certification publish after a newer callback was already
  // discarded as a duplicate against a root it hadn't updated yet.
  //
  // A call owns only notifications tagged by the worker with its current request ID. Other
  // ports' notifications can arrive while this port's request is still waiting in the worker.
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
      collector.requestId = _.uniqueId('auth');
      this._auth.collector = collector;
      // The attempt concludes either way once the request settles, but its own failure outranks a
      // certification failure it provoked: a forced sign-out that couldn't reach the bridge matters
      // more than the rejection that caused it.
      return Promise.resolve().then(() => issueRpc(collector.requestId)).then(
        result => this._concludeAttempt(collector).then(() => result),
        error => this._concludeAttempt(collector).catch(_.noop).then(() => Promise.reject(error))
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
    return tail.catch(_.noop).then(() => {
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
    return Promise.all(_.map(owned, promise => promise.catch(_.noop)))
      .then(() => this._settleOwnedCertifications(collector));
  }

  _handleAuthChange(user, authSerial, authRequestId) {
    const supersededChange = !authRequestId && !this._auth.initialAuthChangeReceived &&
      this._auth.callIssued;
    if (user !== undefined) this._auth.initialAuthChangeReceived = true;
    if (supersededChange) return;
    // Serialize certifications.  The bridge doesn't await our auth listeners, so consecutive
    // callbacks would otherwise overlap:  a second certification could run its interceptors and
    // publish while an earlier one is still in its own onBefore, letting the two land out of
    // order.  The duplicate-user check has to wait for our turn too, or a change queued behind a
    // pending one would be discarded by comparing against a root the queue hasn't updated yet.
    // Capture ownership before queueing the certification. A background change still goes
    // through its interceptors, but only the originating request should report its failure.
    const pending = this._auth.collector;
    const collector = pending && pending.requestId === authRequestId ? pending : undefined;
    const promise = this._enqueueCertification(
      () => {
        if (this.root.user === user) return false;
        return this._certify(user, authSerial);
      },
      collector ? error => {
        if (!collector.failure) collector.failure = error;
      } : _.noop
    );
    if (collector) collector.owned.push(promise);
    return promise;
  }

  // Runs the certification for a candidate user.  A `certify` interceptor rejects the candidate by
  // returning literal `false` from `onBefore`;  every handler is awaited before the verdict is
  // acted on, so a rejecting handler can't race another handler's asynchronous key setup.  A
  // rejected user is never published:  it's signed out from within this turn instead, so that the
  // sign-out doesn't queue behind the certification that asked for it.
  _certify(user, authSerial) {
    // Recorded by the executor rather than read off the operation's result, so that the decision
    // survives a failure in the `certify` hooks that run after it.  An `onAfter` that throws must
    // not leave a rejected candidate signed in at the worker:  the sign-out is what keeps Firebase
    // and the client in step, and the app can't detect the mismatch if it never happens.
    // The verdicts come off the operation rather than the executor's argument, so a refusal still
    // counts when a sibling handler failed before the executor could run.  `Dispatcher` holds the
    // turn until every handler has settled either way, so the cleanup below can't race one that is
    // still installing a key for the candidate being refused.
    let certifying;
    const refuses = () => !!user && _.some(certifying.onBeforeResults, result => result === false);
    return this._dispatcher.execute(
      'auth', 'certify', new Reference(this._tree, '/'), user, onBeforeResults => {
        if (user && _.some(onBeforeResults, result => result === false)) return false;
        if (this.root.user === user) return false;
        if (user) Object.freeze(user);
        this.root.user = user;
        this.root.userid = user && user.uid;
        return true;
      },
      {onOperation: operation => {certifying = operation;}}
    ).then(
      published => refuses() ? this._signOutRejected(authSerial) : published,
      // A hook failure still has to clear out a candidate that was refused, whether the executor
      // got to record that or a sibling handler failed before it ran:  leaving the worker signed in
      // as a user the app refused desyncs it from the client with nothing to detect it.  The
      // sign-out reports its own failure if it has one, and otherwise the hook error stands.
      error => {
        if (!refuses()) return Promise.reject(error);
        return this._clearRejectedUser(authSerial).then(() => Promise.reject(error));
      }
    );
  }

  // Runs `certify` after the certifications already queued, and leaves the queue pointing at it so
  // the next one lines up behind.  `absorb` decides what the queue does with a failure, which is
  // always swallowed there so one bad certification can't wedge those behind it;  the caller still
  // sees it through the returned promise.
  _enqueueCertification(certify, absorb) {
    const promise = this._auth.changePromise.catch(_.noop).then(certify);
    this._auth.changePromise = promise.catch(absorb);
    return promise;
  }

  // Clears out a rejected candidate and reports the rejection.  A failure of the sign-out is the
  // more urgent one, so it's let through in place of the rejection.
  _signOutRejected(authSerial) {
    return this._clearRejectedUser(authSerial).then(() => {
      const error = new Error('Authentication rejected');
      error.code = AUTH_REJECTED;
      return Promise.reject(error);
    });
  }

  // The worker decides whether the refused sign-in is still current. A replacement may sign in
  // after that decision, so an interceptor releasing a shared resource must guard the release
  // where the resource lives.
  async _clearRejectedUser(authSerial) {
    const signOut = async () => this._bridge.unauthIfCurrent(this._rootUrl, authSerial);
    let attempt = signOut();
    const outcome = await attempt.catch(_.noop);
    if (outcome === 'superseded') return;
    // A sibling interceptor could have installed a key after another port signed out. The queued
    // null callback can be a duplicate of our published state because we never published the user.
    if (outcome === 'already-signed-out') return this._certify(null);
    // Successful sign-outs still certify null. Route failures through the usual sign-out hooks,
    // issuing a fresh conditional request only if a hook retries a failed worker operation.
    return this._dispatcher.execute(
      'auth', 'unauthenticate', new Reference(this._tree, '/'), undefined, async () => {
        if (!attempt) attempt = signOut();
        const result = await attempt.catch(error => {
          attempt = undefined;
          throw error;
        });
        if (result !== 'superseded') await this._certify(null);
      }
    );
  }

  // An explicit logout includes its queued null certification in the unauthenticate operation.
  // Its onFailure handlers therefore see a logout failure even if the caller catches the error.
  _signOut(collect, certifyNull) {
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
        return certifyNull(null).then(() => collect(id => this._bridge.unauth(this._rootUrl, id)));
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
