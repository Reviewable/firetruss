import {test} from 'node:test';
import assert from 'node:assert/strict';
import _ from 'lodash';

import './Truss.test.setup.js';
import Dispatcher from './Dispatcher.js';
import MetaTree, {AUTH_REJECTED} from './MetaTree.js';

// The bridge doesn't await auth listeners, so it can deliver consecutive callbacks that overlap.
// Pass `withholdAuth` to keep the auth RPCs pending until `resolveAuth()` releases them by token,
// which is how a call's own certification result gets separated from later background ones.
function createMetaTree(
    {unauth, withholdAuth, reportSignOut, reportSignIn, authResults = {}} = {}) {
  let handleAuthChange, requestId, currentUser, serial = 0;
  const unauthCalls = [];
  const authCalls = [];
  // Every bridge request in order, so a test can assert how they interleave.
  const requests = [];
  const pendingAuth = new Map();
  // The worker resolves an auth request with the user it signed in (`userToJson(result.user)`), so
  // the stub does too:  a call uses that to know an auth change answering it is on its way.
  const authenticate = (token, id) => {
    requestId = id;
    authCalls.push(token);
    requests.push('authenticate');
    if (withholdAuth) return new Promise(resolve => {pendingAuth.set(token, resolve);});
    const user = _.isFunction(authResults) ? authResults(authCalls.length) : authResults[token];
    // The worker reports the auth change its request caused before resolving the request, since
    // Firebase notifies its listeners before settling the call and the worker preserves that order.
    if (reportSignIn) currentUser = user;
    const reported = reportSignIn ?
      Promise.resolve(handleAuthChange(user, ++serial, id)).catch(_.noop) : Promise.resolve();
    return reported.then(() => user);
  };
  const bridge = {
    onAuth: (rootUrl, callback, context) => {handleAuthChange = callback.bind(context);},
    trackServer: () => undefined,
    on: () => undefined,
    off: () => undefined,
    unauth: (url, id) => {
      requestId = id;
      unauthCalls.push(true);
      requests.push('unauth');
      const result = unauth ? unauth() : Promise.resolve();
      // The worker reports the resulting sign-out, like the real one does.
      if (reportSignOut) {
        result.then(
          () => Promise.resolve(handleAuthChange(null, ++serial, id)).catch(_.noop), _.noop);
      }
      return result;
    },
    unauthIfCurrent: async (url, expected) => {
      if (currentUser === null) return 'already-signed-out';
      if (expected !== serial) return 'superseded';
      await bridge.unauth(url);
      return 'signed-out';
    },
    authWithCustomToken: (rootUrl, token, id) => authenticate(token, id),
    authAnonymously: (rootUrl, id) => authenticate(undefined, id)
  };
  const dispatcher = new Dispatcher(bridge);
  const metaTree = new MetaTree('https://example.firebaseio.com', {}, bridge, dispatcher);
  return {
    deliver: (user, own = true) => {
      currentUser = user;
      return handleAuthChange(user, ++serial, own ? requestId : undefined);
    },
    dispatcher, metaTree, unauthCalls, authCalls, requests,
    resolveAuth: (token, user) => {
      const resolve = pendingAuth.get(token);
      assert.ok(resolve, `no auth RPC pending for ${token}`);
      pendingAuth.delete(token);
      resolve(user);
    }
  };
}

// Lets every already-scheduled microtask and timer callback run, so that a test can assert on what
// the implementation did or didn't start rather than on a fixed number of ticks.
function deliverInitialSignOut(metaTree) {
  return Promise.resolve(metaTree._handleAuthChange(null)).catch(_.noop);
}

function drain() {
  return new Promise(resolve => {setTimeout(resolve, 10);});
}


// Mimics the client's key handling:  a sign-in installs the key before its user is published, and
// a sign-out releases it afterwards, both via an asynchronous worker.
function interceptCertifications(dispatcher, metaTree, log) {
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (!op.operand) return;
      return Promise.resolve().then(() => Promise.resolve()).then(() => {log.push('install');});
    },
    onAfter: op => {
      if (op.operand || metaTree.root.user) return;
      return Promise.resolve().then(() => {log.push('release');});
    }
  });
}

function settle(promise) {
  return Promise.resolve(promise).then(_.constant('resolved'), error => error);
}

// Resolves to 'hung' rather than waiting forever, so a deadlock fails the assertion it belongs to
// instead of timing out the whole run.
function race(promise, label = 'hung') {
  return Promise.race([
    settle(promise),
    new Promise(resolve => {setTimeout(() => resolve(label), 250);})
  ]);
}

test('certifications are serialized when the bridge delivers them back to back', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree();
  const log = [];
  interceptCertifications(dispatcher, metaTree, log);

  const first = deliver({uid: 'github:1'});
  const second = deliver(null);
  await Promise.all([first, second]);

  assert.equal(metaTree.root.userid, null, 'published the users out of order');
  assert.deepEqual(log, ['install', 'release']);
});

test('a sign-in delivered during a sign-out keeps its key', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree();
  const log = [];
  interceptCertifications(dispatcher, metaTree, log);

  const first = deliver(null);
  const second = deliver({uid: 'github:2'});
  await Promise.all([first, second]);

  // Serialized, the sign-out releases first and the sign-in reinstalls; what must never happen is
  // ending with a published user and no key.
  assert.equal(metaTree.root.userid, 'github:2');
  assert.equal(log[log.length - 1], 'install', 'left a signed-in user without a key');
});

test('a sign-out queued behind a sign-in is not discarded as a duplicate', async () => {
  const {deliver, metaTree} = createMetaTree();
  // Establish a signed-out root first, so the duplicate check has a null to compare against.
  await deliver(null);
  assert.equal(metaTree.root.user, null);

  const first = deliver({uid: 'github:1'});
  const second = deliver(null);
  await Promise.all([first, second]);

  assert.equal(metaTree.root.userid, null, 'stayed signed in after a sign-out');
  assert.equal(metaTree.root.user, null);
});

test('a failed certification does not wedge the queue', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree();
  let fail = true;
  dispatcher.intercept('certify', {
    onBefore: () => {
      if (!fail) return;
      fail = false;
      return Promise.reject(new Error('interceptor blew up'));
    }
  });

  await deliver({uid: 'github:1'}).catch(() => undefined);
  await deliver({uid: 'github:2'});

  assert.equal(metaTree.root.userid, 'github:2');
});

// A bridge callback that arrives only after the queued turn has started is the case that defeats
// any synchronous "are we certifying" flag, so deliver the second one from inside onBefore.
test('a sign-out delivered after the sign-in turn starts is not discarded', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree();
  await deliver(null);
  let delivered;
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (!op.operand || delivered) return;
      delivered = Promise.resolve(deliver(null)).catch(() => undefined);
      return Promise.resolve().then(() => Promise.resolve());
    }
  });

  await deliver({uid: 'github:1'});
  await delivered;

  assert.equal(metaTree.root.userid, null, 'the late sign-out was dropped');
});

test('a certify onBefore rejects its user by returning false', async () => {
  const {deliver, dispatcher, metaTree, unauthCalls} = createMetaTree();
  await deliver(null);
  dispatcher.intercept('certify', {onBefore: op => op.operand ? false : undefined});

  const error = await settle(deliver({uid: 'github:1'}));

  assert.equal(error.code, 'AUTH_REJECTED');
  assert.equal(metaTree.root.user, null, 'published a rejected user');
  assert.equal(unauthCalls.length, 1, 'never signed the worker out');
});

test('a delayed refusal skips sign-out hooks and preserves the replacement sign-in', async () => {
  const {deliver, dispatcher, metaTree, unauthCalls} = createMetaTree();
  await deliver(null);
  let release;
  let started;
  const entered = new Promise(resolve => {started = resolve;});
  const gate = new Promise(resolve => {release = resolve;});
  const logouts = [];
  dispatcher.intercept('certify', {onBefore: async op => {
    if (op.operand && op.operand.claims.signInId === 'first') {
      started();
      await gate;
      return false;
    }
  }});
  dispatcher.intercept('unauthenticate', {onBefore: () => {logouts.push(true);}});
  const refused = settle(deliver({uid: 'same', claims: {signInId: 'first'}}));
  await entered;
  const replacement = deliver({uid: 'same', claims: {signInId: 'second'}});
  release();
  assert.equal((await refused).code, AUTH_REJECTED);
  await replacement;
  assert.equal(metaTree.root.user.claims.signInId, 'second');
  assert.deepEqual([logouts, unauthCalls], [[], []]);
});

test('a queued sign-in succeeds after refusing a foreign identity', async () => {
  const {deliver, dispatcher, metaTree, resolveAuth} = createMetaTree({withholdAuth: true});
  await deliver(null);
  dispatcher.intercept('certify', {
    onBefore: op => op.operand && op.operand.uid === 'alice' ? false : undefined
  });
  const login = metaTree.authenticate('bob');
  await drain();
  const refused = settle(deliver({uid: 'alice'}, false));
  const bob = {uid: 'bob'};
  const accepted = deliver(bob);
  resolveAuth('bob', bob);
  assert.equal((await refused).code, AUTH_REJECTED);
  await accepted;
  assert.equal(await login, bob);
  assert.equal(metaTree.root.userid, 'bob');
});

test('a refusal unwinds a sibling installation after a remote sign-out', async () => {
  const {deliver, dispatcher, unauthCalls} = createMetaTree();
  await deliver(null);
  let release, key;
  const gate = new Promise(resolve => {release = resolve;});
  dispatcher.intercept('certify', {onBefore: op => op.operand ? false : undefined});
  dispatcher.intercept('certify', {
    onBefore: async op => {
      if (!op.operand) return;
      await gate;
      key = op.operand.uid;
    },
    onAfter: op => {if (!op.operand) key = null;}
  });
  const refused = settle(deliver({uid: 'alice'}));
  await drain();
  const signedOut = deliver(null, false);
  release();
  assert.equal((await refused).code, AUTH_REJECTED);
  await signedOut;
  assert.equal(key, null);
  assert.deepEqual(unauthCalls, []);
});

test('a rejection decided after an await still blocks publication', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree();
  await deliver(null);
  dispatcher.intercept('certify', {
    onBefore: async op => {
      if (!op.operand) return;
      await Promise.resolve();
      return false;
    }
  });

  const error = await settle(deliver({uid: 'github:1'}));

  assert.equal(error.code, 'AUTH_REJECTED');
  assert.equal(metaTree.root.user, null);
});

// All handlers have to settle before the verdict is acted on, or a rejecting handler could race a
// sibling that's still installing a key for the user being rejected.
test('a false verdict waits for a still-running async handler', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree();
  await deliver(null);
  const log = [];
  dispatcher.intercept('certify', {onBefore: op => op.operand ? false : undefined});
  dispatcher.intercept('certify', {
    onBefore: async op => {
      if (!op.operand) return;
      await Promise.resolve();
      await Promise.resolve();
      log.push('slow handler finished');
    }
  });

  const error = await settle(deliver({uid: 'github:1'}));

  assert.equal(error.code, 'AUTH_REJECTED');
  assert.deepEqual(log, ['slow handler finished'], 'acted on the verdict before handlers settled');
  assert.equal(metaTree.root.user, null);
});

test('authenticate rejects when its certification fails', async () => {
  const {deliver, dispatcher, metaTree} =
    createMetaTree({reportSignIn: true, authResults: {token: {uid: 'github:1'}}});
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (!op.operand) return;
      return Promise.reject(new Error('cannot certify'));
    }
  });

  // Establish an initial auth change first, so the delivered user isn't marked superseded before
  // it's ever certified.
  await deliver(null);

  await assert.rejects(metaTree.authenticate('token'), {message: 'cannot certify'});
  assert.equal(metaTree.root.userid, null);
});

test('authenticate rejects with AUTH_REJECTED when an interceptor refuses its user', async () => {
  const {deliver, dispatcher, metaTree} =
    createMetaTree({reportSignIn: true, authResults: {token: {uid: 'github:1'}}});
  await deliver(null);
  dispatcher.intercept('certify', {onBefore: op => op.operand ? false : undefined});

  const error = await settle(metaTree.authenticate('token'));
  assert.equal(error.code, 'AUTH_REJECTED');
  assert.equal(metaTree.root.user, null);
});

// Client calls are fully serialized, so the second waits for the first rather than interleaving
// with it and inheriting its certification.
test('a second auth call waits for the first to finish', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree({
    reportSignIn: true,
    authResults: {'token-a': {uid: 'github:a'}, 'token-b': {uid: 'github:b'}}
  });
  await deliver(null);
  const log = [];
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (!op.operand) return;
      log.push(`certifying ${op.operand.uid}`);
      return Promise.resolve().then(() => Promise.resolve());
    }
  });

  const first = metaTree.authenticate('token-a');
  const second = metaTree.authenticate('token-b');
  await first;
  await second;

  assert.deepEqual(log, ['certifying github:a', 'certifying github:b']);
  assert.equal(metaTree.root.userid, 'github:b');
});

test('each auth call sees only its own certification failure', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree({
    reportSignIn: true,
    authResults: {'token-a': {uid: 'github:a'}, 'token-b': {uid: 'github:b'}}
  });
  await deliver(null);
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (op.operand && op.operand.uid === 'github:a') {
        return Promise.reject(new Error('A rejected'));
      }
    }
  });

  await assert.rejects(metaTree.authenticate('token-a'), {message: 'A rejected'});

  const second = metaTree.authenticate('token-b');

  await second;
  assert.equal(metaTree.root.userid, 'github:b', 'the second call inherited the first failure');
});

test('an authentication that fails before certifying leaves the queue usable', async () => {
  const {deliver, dispatcher, metaTree} =
    createMetaTree({reportSignIn: true, authResults: {good: {uid: 'github:1'}}});
  await deliver(null);
  let failNext = true;
  dispatcher.intercept('authenticate', {
    onBefore: () => {
      if (!failNext) return;
      failNext = false;
      return Promise.reject(new Error('authenticate rejected'));
    }
  });

  // This one dies without ever producing an auth callback, so it must not strand the next call.
  await assert.rejects(metaTree.authenticate('bad'), {message: 'authenticate rejected'});

  assert.equal(
    await race(metaTree.authenticate('good')), 'resolved', 'the failed call stranded the queue');
  assert.equal(metaTree.root.userid, 'github:1');
});

// An already-null client user says nothing about the worker, which may still be authenticated.
test('unauthenticate signs the worker out even when the user is already null', async () => {
  const {deliver, metaTree, unauthCalls} = createMetaTree();
  await deliver(null);
  assert.equal(metaTree.root.user, null);

  await metaTree.unauthenticate();

  assert.equal(unauthCalls.length, 1, 'skipped the worker sign-out');
});

test('a logout failure reaches an unauthenticate onFailure', async () => {
  const {deliver, dispatcher, metaTree} =
    createMetaTree({unauth: () => Promise.reject(new Error('worker sign-out failed'))});
  await deliver({uid: 'github:1'});
  const failures = [];
  dispatcher.intercept('unauthenticate', {
    onFailure: op => {failures.push([op.method, op.error.message]);}
  });

  await assert.rejects(metaTree.unauthenticate(), {message: 'worker sign-out failed'});
  // onFailure callbacks are dispatched on a timeout.
  await new Promise(resolve => {setTimeout(resolve, 0);});

  assert.deepEqual(failures, [['unauthenticate', 'worker sign-out failed']]);
});

test('a null certification failure reaches an unauthenticate onFailure', async () => {
  const {deliver, dispatcher, metaTree, unauthCalls} = createMetaTree();
  await deliver({uid: 'github:1'});
  const failures = [];
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (op.operand) return;
      return Promise.reject(new Error('key cleanup failed'));
    }
  });
  dispatcher.intercept('unauthenticate', {
    onFailure: op => {failures.push([op.method, op.error.message]);}
  });

  await assert.rejects(metaTree.unauthenticate(), {message: 'key cleanup failed'});
  await new Promise(resolve => {setTimeout(resolve, 0);});

  assert.deepEqual(failures, [['unauthenticate', 'key cleanup failed']]);
  assert.equal(unauthCalls.length, 0, 'signed the worker out despite failed cleanup');
});

// pkaminski:  the 'rejected' outcome used to be examined only after Dispatcher.execute() had
// finished onAfter, so a throwing certify onAfter skipped the sign-out entirely and left Firebase
// holding a login the client had refused, with no unauthenticate.onFailure to detect it.
test('a rejected candidate is signed out even when a certify onAfter fails', async () => {
  const {deliver, dispatcher, metaTree, unauthCalls} = createMetaTree();
  await deliver(null);
  dispatcher.intercept('certify', {
    onBefore: op => op.operand ? false : undefined,
    onAfter: op => {
      if (op.operand) throw new Error('after hook failed');
    }
  });

  const error = await settle(deliver({uid: 'github:1'}));

  assert.equal(error.message, 'after hook failed', 'lost the hook error');
  assert.equal(metaTree.root.user, null, 'published a rejected user');
  assert.equal(unauthCalls.length, 1, 'skipped the worker sign-out for a rejected candidate');
});

test('a failed sign-out outranks a certify onAfter failure', async () => {
  const {deliver, dispatcher} =
    createMetaTree({unauth: () => Promise.reject(new Error('worker sign-out failed'))});
  await deliver(null);
  const failures = [];
  dispatcher.intercept('certify', {
    onBefore: op => op.operand ? false : undefined,
    onAfter: op => {
      if (op.operand) throw new Error('after hook failed');
    }
  });
  dispatcher.intercept('unauthenticate', {onFailure: op => {failures.push(op.method);}});

  const error = await settle(deliver({uid: 'github:1'}));
  // onFailure callbacks are dispatched on a timeout.
  await new Promise(resolve => {setTimeout(resolve, 0);});

  assert.equal(error.message, 'worker sign-out failed');
  assert.deepEqual(failures, ['unauthenticate'], 'the logout failure never reached an onFailure');
});

// Codex:  the sign-out that clears a rejected candidate makes the worker report a null auth change,
// and treating that as a superseding outcome cleared the AUTH_REJECTED it was cleaning up after, so
// `authenticate()` resolved successfully on a candidate its own interceptor had refused.
test('a rejection survives the cleanup sign-out it triggers', async () => {
  const {dispatcher, metaTree} = createMetaTree({
    reportSignIn: true, reportSignOut: true, authResults: {token: {uid: 'github:1'}}
  });
  await deliverInitialSignOut(metaTree);
  dispatcher.intercept('certify', {onBefore: op => op.operand ? false : undefined});

  const error = await race(metaTree.authenticate('token'));
  assert.equal(error.code, AUTH_REJECTED, 'the cleanup sign-out buried the rejection');
  assert.equal(metaTree.root.user, null);
});

// Codex:  a rejection has to survive the sign-out cleaning it up, but not a retry of the same
// operation.  Holding it across attempts made a successful retry reject with the previous
// candidate's stale AUTH_REJECTED, and an always-retrying onError loop forever.
test('a retried authentication is not rejected by the previous attempt', async () => {
  const {dispatcher, metaTree} = createMetaTree({
    reportSignIn: true, reportSignOut: true,
    authResults: attempt => ({uid: attempt === 1 ? 'bad' : 'good'})
  });
  await deliverInitialSignOut(metaTree);
  dispatcher.intercept('certify', {
    onBefore: op => op.operand && op.operand.uid === 'bad' ? false : undefined
  });
  let retried = false;
  dispatcher.intercept('authenticate', {
    onError: () => {
      if (retried) return false;
      retried = true;
      return true;
    }
  });

  assert.equal(
    await race(metaTree.authenticate('token')), 'resolved',
    'the retry inherited the first attempt\'s rejection');
  assert.equal(metaTree.root.userid, 'good');
});

// Codex:  wrapping the pre-emptive null certification in the collection window opened it before the
// bridge request went out, so an unrelated callback delivered while that certification waited on
// its own interceptors failed the logout even though the worker sign-out itself succeeded.
test('a background failure before the logout request is not the logout\'s own', async () => {
  const {deliver, dispatcher, metaTree, unauthCalls} = createMetaTree();
  await deliver({uid: 'someone'});
  let releaseNull;
  const failures = [];
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (!op.operand) return new Promise(resolve => {releaseNull = resolve;});
      if (op.operand.uid === 'background') return Promise.reject(new Error('background failed'));
    }
  });
  dispatcher.intercept('unauthenticate', {onFailure: op => {failures.push(op.error.message);}});

  const unauthenticated = race(metaTree.unauthenticate());
  await drain();
  assert.deepEqual(unauthCalls, [], 'sent the sign-out before its certification finished');

  // An unrelated candidate arrives and fails to certify, before the sign-out request exists.
  const background = Promise.resolve(deliver({uid: 'background'})).catch(() => undefined);
  await drain();
  releaseNull();
  await background;

  assert.equal(await unauthenticated, 'resolved', 'a background failure failed the logout');
  assert.equal(unauthCalls.length, 1, 'skipped the worker sign-out');
  // onFailure callbacks are dispatched on a timeout.
  await new Promise(resolve => {setTimeout(resolve, 0);});
  assert.deepEqual(failures, [], 'reported a background failure as a logout failure');
});

// Codex:  `Dispatcher.begin` rejects its `Promise.all` as soon as one handler fails, discarding the
// results, so a sibling handler's `false` verdict was lost and the rejected candidate was never
// signed out.  Firebase then kept a session the app had explicitly refused, with nothing to detect
// it.  The hook error is still what the caller sees.
test('a false verdict survives a sibling certify hook failing', async () => {
  const {deliver, dispatcher, metaTree, unauthCalls} = createMetaTree({
    reportSignIn: true, authResults: {token: {uid: 'refused'}}
  });
  await deliver(null);
  dispatcher.intercept('certify', {onBefore: op => op.operand ? false : undefined});
  dispatcher.intercept('certify', {
    onBefore: op => op.operand ? Promise.reject(new Error('sibling hook failed')) : undefined
  });

  const error = await race(metaTree.authenticate('token'));

  assert.equal(error.message, 'sibling hook failed', 'lost the hook error');
  assert.equal(metaTree.root.user, null, 'published a refused candidate');
  assert.equal(unauthCalls.length, 1, 'left the worker signed in as a refused user');
});

// Every `onBefore` settles before any of them is acted on, whatever the operation, and the first
// failure is the one reported.  A handler that never settles holds its operation rather than being
// rescued by a sibling's rejection, which is covered by the certification tests below.
test('an onBefore failure is reported once its siblings have settled', async () => {
  const {dispatcher} = createMetaTree();
  const log = [];
  dispatcher.intercept('write', {onBefore: () => Promise.reject(new Error('refused'))});
  dispatcher.intercept('write', {
    onBefore: () => new Promise(resolve => {
      setTimeout(() => {log.push('sibling settled'); resolve();}, 20);
    })
  });

  const error = await race(dispatcher.execute('write', 'set', null, 1, () => undefined));
  log.push(`reported ${error.message}`);

  assert.deepEqual(
    log, ['sibling settled', 'reported refused'],
    'acted on the failure before its sibling had settled');
});

// pkaminski:  a certification holds its turn until every `onBefore` has settled, including when one
// of them rejects.  Otherwise the cleanup for a refused candidate races a sibling that's still
// installing a key, and the client ends up null with the key installed.
test('a refusal waits for every handler before clearing the candidate', async () => {
  const {deliver, dispatcher, metaTree, unauthCalls} = createMetaTree();
  await deliver(null);
  const log = [];
  dispatcher.intercept('certify', {onBefore: op => op.operand ? false : undefined});
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (op.operand) throw new Error('hook threw');
    }
  });
  dispatcher.intercept('certify', {
    onBefore: op => op.operand ?
      new Promise(resolve => {setTimeout(() => {log.push('key installed'); resolve();}, 20);}) :
      undefined
  });
  dispatcher.intercept('unauthenticate', {
    onBefore: () => {log.push('key cleared');}
  });

  const error = await settle(deliver({uid: 'github:1'}));
  log.push('settled');

  assert.equal(error.message, 'hook threw', 'lost the hook error');
  assert.equal(metaTree.root.user, null, 'published a refused candidate');
  assert.equal(unauthCalls.length, 1, 'skipped the worker sign-out');
  assert.deepEqual(
    log, ['key installed', 'key cleared', 'settled'],
    'cleared the key before a sibling had finished installing one');
});

// pkaminski:  public `unauthenticate()` certifies null pre-emptively, and that certification has to
// be on the same queue as the bridge's own, hooks included.  Otherwise a token refresh delivered
// while the null cleanup's hooks are pending certifies and republishes the user, leaving an
// interval where the client shows a signed-in uid whose key the cleanup has already released.
test('a public logout certification is serialized with the bridge callbacks', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree();
  await deliver({uid: 'github:1'});
  const log = [];
  let releaseCleanup;
  dispatcher.intercept('certify', {
    onAfter: op => {
      if (op.operand) return;
      // The null cleanup releases the key here, and is held mid-flight.
      return new Promise(resolve => {
        releaseCleanup = () => {log.push('key released'); resolve();};
      });
    }
  });

  const unauthenticated = race(metaTree.unauthenticate());
  await drain();

  // A token refresh for the same user arrives while that cleanup is still running.
  const refreshed = Promise.resolve(deliver({uid: 'github:1', claims: {fresh: true}}))
    .catch(() => undefined);
  await drain();
  log.push(`published while cleaning up: ${metaTree.root.userid}`);

  releaseCleanup();
  await Promise.all([unauthenticated, refreshed]);

  // The refresh has to wait its turn.  What must never happen is it publishing the user while the
  // cleanup that releases that user's key is still in flight;  that it lands afterwards is the
  // bridge's business, and a later notification settles the final state.
  assert.equal(
    _.find(log, entry => _.startsWith(entry, 'published')),
    'published while cleaning up: null',
    'republished the user while its key was being released');
});

// pkaminski: `end()` released the turn as soon as one `onAfter` rejected, so the certification
// queue
// treated it as finished while a sibling was still cleaning up.  Cleanup is part of the serialized
// turn, so the turn has to outlast every after handler, failing or not.
test('a turn is held until every onAfter has settled', async () => {
  const {deliver, dispatcher} = createMetaTree();
  await deliver(null);
  const log = [];
  dispatcher.intercept('certify', {
    onAfter: op => {
      if (op.operand) throw new Error('after hook threw');
    }
  });
  dispatcher.intercept('certify', {
    onAfter: op => op.operand ?
      new Promise(resolve => {setTimeout(() => {log.push('sibling finished'); resolve();}, 20);}) :
      undefined
  });

  const error = await settle(deliver({uid: 'github:1'}));
  log.push(`reported ${error.message}`);

  assert.deepEqual(
    log, ['sibling finished', 'reported after hook threw'],
    'ended the turn while an after handler was still running');
});

// pkaminski: `Dispatcher` reruns the executor to retry, so every attempt issues its own request and
// each has to drain the certifications queued before it. Draining once, ahead of the first attempt,
// let a refusal queued during that attempt run its cleanup against the retry's newer login.
test('each auth attempt drains the certifications queued before it', async () => {
  const {deliver, dispatcher, metaTree, requests, resolveAuth} = createMetaTree({
    withholdAuth: true, authResults: {token: {uid: 'retried'}}
  });
  await deliver(null);
  let releaseFirst, releaseBackground;
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (!op.operand) return;
      // The first attempt's own certification is held, so its request settles while it's pending.
      if (op.operand.uid === 'first') {
        return new Promise((resolve, reject) => {releaseFirst = reject;});
      }
      // Queued behind it, and refuses only once released.
      if (op.operand.uid === 'background') {
        return new Promise(resolve => {releaseBackground = () => resolve(false);});
      }
    }
  });
  let retried = false;
  dispatcher.intercept('authenticate', {
    onError: () => {
      if (retried) return false;
      retried = true;
      return true;
    }
  });

  const authenticated = race(metaTree.authenticate('token'));
  await drain();
  // The first attempt's answer arrives and parks;  its request then settles.
  Promise.resolve(deliver({uid: 'first'})).catch(() => undefined);
  await drain();
  resolveAuth('token');
  await drain();
  // A background candidate queues behind that held certification.
  Promise.resolve(deliver({uid: 'background'})).catch(() => undefined);
  await drain();

  // The first certification fails, so `onError` asks for a retry.
  releaseFirst(new Error('first attempt failed'));
  await drain();
  releaseBackground();
  await drain();
  if (_.includes(requests, 'authenticate')) resolveAuth('token');

  await authenticated;
  await drain();

  // The refusal's logout has to land before the retry's request, not after it.
  assert.deepEqual(
    requests, ['authenticate', 'unauth', 'authenticate'],
    'issued the retry before draining the refusal queued behind it');
});

// The sign-out that clears a rejected candidate matters more than the rejection that caused it.
test('a failed forced sign-out takes precedence over the rejection', async () => {
  const {deliver, dispatcher, metaTree} =
    createMetaTree({unauth: () => Promise.reject(new Error('worker sign-out failed'))});
  await deliver(null);
  dispatcher.intercept('certify', {onBefore: op => op.operand ? false : undefined});

  const error = await settle(deliver({uid: 'github:1'}));

  assert.equal(error.message, 'worker sign-out failed');
  assert.equal(metaTree.root.user, null);
});

// Reentrant public auth calls from a certification interceptor are not supported;  an interceptor
// rejects its user by returning false instead.  Verify the documented behaviour rather than a hang.
test('a nested public auth call from an interceptor is not supported', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree();
  await deliver(null);
  let nested;
  dispatcher.intercept('certify', {
    onAfter: op => {
      if (!op.operand || nested) return;
      nested = metaTree.unauthenticate();
      return race(nested);
    }
  });

  assert.equal(await race(deliver({uid: 'github:1'})), 'hung');
});
// Repro tests appended to MetaTree.test.js

// pkaminski gh-4033197670:  resetting the certification chain when a call claims the queue orphans
// an in-flight certification.  The paused certification completes against the orphaned tail and
// publishes its user, while the sign-out delivered meanwhile was dropped as a duplicate by
// comparing against a root that the orphaned turn hadn't updated yet.
test('a sign-out delivered while a call waits on a paused certification is not lost', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree();
  await deliver(null);
  let release;
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (op.operand && op.operand.uid === 'old') {
        return new Promise(resolve => {release = resolve;});
      }
    }
  });

  // An unsolicited sign-in parks in onBefore, before the root has been updated.
  const oldCertification = Promise.resolve(deliver({uid: 'old'})).catch(() => undefined);
  await Promise.resolve();

  // The app issues a call while that certification is still paused, then the bridge reports a
  // sign-out that supersedes it.
  const authenticated = metaTree.authenticate('next');
  await Promise.resolve();
  const signedOut = Promise.resolve(deliver(null)).catch(() => undefined);
  await Promise.resolve();

  release();
  await Promise.all([oldCertification, signedOut]);
  await race(authenticated);

  assert.notEqual(metaTree.root.userid, 'old', 'published the stale user after a sign-out');
});

// pkaminski gh-4033197683:  clearing pendingFailure when a call claims the queue lets the orphaned
// tail's recovery handler refill the slot, so the new call rejects with a background error.
test('a background certification failure does not leak into the next call', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree();
  await deliver(null);
  let release, paused;
  // Resolves once the background handler has actually been entered, so the test doesn't depend on
  // how many microtasks the dispatcher takes to get there.
  const entered = new Promise(resolveEntered => {
    dispatcher.intercept('certify', {
      onBefore: op => {
        if (!op.operand) return;
        if (op.operand.uid === 'background' && !paused) {
          paused = true;
          return new Promise((resolve, reject) => {
            release = reject;
            resolveEntered();
          });
        }
      }
    });
  });

  const background = Promise.resolve(deliver({uid: 'background'})).catch(() => undefined);
  await entered;

  const authenticated = metaTree.authenticate('token');
  await Promise.resolve();
  release(new Error('old background failure'));
  await background;
  Promise.resolve(deliver({uid: 'new'})).catch(() => undefined);

  assert.equal(
    await race(authenticated), 'resolved', 'the call inherited a background failure');
  assert.equal(metaTree.root.userid, 'new');
});

// pkaminski gh-4033197643:  a call must finish on the certification result captured when its RPC
// settled, not on whatever the chain holds later.  A background failure arriving after settlement
// belongs to the next turn's drain, not to this call.
// pkaminski gh-4033197643:  a call must finish on the certification result captured when its RPC
// settled, not on whatever the chain holds later.  A background failure arriving after settlement
// belongs to the next turn's drain, not to this call.
test(
  'a certification failing after the RPC settles does not fail the call',
  async () => {
    const {deliver, dispatcher, metaTree} = createMetaTree();
    await deliver(null);
    let release, held;
    // Resolves once the held certification has actually entered onBefore, so the test doesn't have
    // to guess how many ticks that takes.
    const reached = new Promise(resolveReached => {
      dispatcher.intercept('certify', {
        onBefore: op => {
          if (!op.operand) return;
          if (op.operand.uid === 'late') {
            return Promise.reject(new Error('late background failure'));
          }
          if (held) return;
          held = true;
          return new Promise(resolve => {
            release = resolve;
            resolveReached();
          });
        }
      });
    });

    const authenticated = race(metaTree.authenticate('token'));
    await drain();
    // Hold this call's own certification open, then let it finish, so the call's window closes.
    Promise.resolve(deliver({uid: 'mine'})).catch(() => undefined);
    await reached;
    release();
    await drain();
    // Only now does an unrelated background certification fail;  it belongs to no call.
    Promise.resolve(deliver({uid: 'late'})).catch(() => undefined);

    assert.equal(await authenticated, 'resolved', 'a later background failure failed the call');
  });

// pkaminski gh-4033197605:  with a shared failure slot the first call to finish consumed it and the
// outcomes got crossed.  These two document that each call reports its own outcome once
// `firetruss-worker` delivers auth changes in Firebase's order, each with its own response;  they
// pass against the shared slot too, since that ordering alone avoids the crossing.  The unordered
// batch that crossed them is covered by firetruss-worker#27, not here.
function testBatchedAuthCalls(failing) {
  test(
    `batched auth calls report their own outcome when ${failing} fails`,
    async () => {
      const {deliver, dispatcher, metaTree, resolveAuth} = createMetaTree({withholdAuth: true});
      await deliver(null);
      dispatcher.intercept('certify', {
        onBefore: op => {
          if (op.operand && op.operand.uid === failing) {
            return Promise.reject(new Error(`${failing} failed`));
          }
        }
      });

      // Both calls are issued before either worker response comes back, but each call's callback
      // arrives with its own response:  `firetruss-worker` serializes the `userToJson` results, so
      // a later callback can't overtake an earlier request's.
      const first = race(metaTree.authenticate('token-a'));
      const second = race(metaTree.authenticate('token-b'));
      await drain();
      Promise.resolve(deliver({uid: 'a'})).catch(() => undefined);
      resolveAuth('token-a');
      await drain();
      Promise.resolve(deliver({uid: 'b'})).catch(() => undefined);
      resolveAuth('token-b');

      const outcomes = {a: await first, b: await second};
      const other = failing === 'a' ? 'b' : 'a';
      assert.equal(
        outcomes[failing].message, `${failing} failed`,
        `${failing} did not report its own failure`);
      assert.equal(outcomes[other], 'resolved', `${other} inherited ${failing}'s failure`);
    });
}

testBatchedAuthCalls('a');
testBatchedAuthCalls('b');

// pkaminski gh-4033197560:  the operation's own failure has to win over a certification failure it
// provoked, which is what the comment in _runAuthCall promises.
test('a logout failure takes precedence over a concurrent certification failure', async () => {
  const {deliver, dispatcher, metaTree} =
    createMetaTree({unauth: () => Promise.reject(new Error('worker logout failure'))});
  await deliver({uid: 'github:1'});
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (op.operand) return Promise.reject(new Error('background certification failure'));
    }
  });

  const unauthenticated = metaTree.unauthenticate();
  await Promise.resolve();
  Promise.resolve(deliver({uid: 'background'})).catch(() => undefined);

  const error = await race(unauthenticated);
  assert.equal(error.message, 'worker logout failure', 'the certification error won');
});

// pkaminski gh-4033197643:  "capture a fixed certification result at RPC settlement, preserving
// that snapshot's errors".  Documents the boundary rather than pinning a fix:  it passes against
// the shared failure slot as well, since a single call has nothing to cross with.
// The auth change that answers a call arrives in the same batch as the
// response and ahead of it, since Firebase fires `onIdTokenChanged` before resolving the sign-in
// and `firetruss-worker` preserves that order, so the call must report that certification's
// failure.
test('a call reports the failure of the certification that answered it', async () => {
  const {deliver, dispatcher, metaTree, resolveAuth} = createMetaTree({withholdAuth: true});
  await deliver(null);
  dispatcher.intercept('certify', {
    onBefore: op => op.operand ? Promise.reject(new Error('cannot certify')) : undefined
  });

  const authenticated = race(metaTree.authenticate('token'));
  await drain();
  // One batch, applied synchronously:  the auth change, then the response that carries the user.
  Promise.resolve(deliver({uid: 'github:1'})).catch(() => undefined);
  resolveAuth('token', {uid: 'github:1'});

  const error = await authenticated;
  assert.equal(error.message, 'cannot certify', 'the call lost its own certification failure');
  assert.equal(metaTree.root.user, null, 'published an uncertified user');
});

// Codex:  the collector is reserved when the call is issued and marked running before the
// predecessor drain, so an unrelated callback arriving during that drain falls inside the call's
// window and its certification failure rejects an otherwise successful authentication.
test('a background failure during the predecessor drain is not the call\'s own', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree({authResults: {token: {uid: 'mine'}}});
  await deliver(null);
  let releaseSlow;
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (!op.operand) return;
      if (op.operand.uid === 'slow') return new Promise(resolve => {releaseSlow = resolve;});
      if (op.operand.uid === 'background') return Promise.reject(new Error('background boom'));
    }
  });

  // An earlier certification parks, keeping the queue pending.
  const slow = Promise.resolve(deliver({uid: 'slow'})).catch(() => undefined);
  await drain();

  // The call is issued and has to wait out that certification.
  const authenticated = race(metaTree.authenticate('token'));
  await Promise.resolve();

  // An unrelated callback arrives while the call is still waiting, and fails to certify.
  const background = Promise.resolve(deliver({uid: 'background'})).catch(() => undefined);
  await drain();

  releaseSlow();
  await Promise.all([slow, background]);
  Promise.resolve(deliver({uid: 'mine'})).catch(() => undefined);

  assert.equal(await authenticated, 'resolved', 'reported a background failure as its own');
  assert.equal(metaTree.root.userid, 'mine');
});

// Codex:  the collected certification failure used to be awaited inside the dispatcher executor, so
// the enclosing operation observed it.  Reporting it after `execute()` resolved meant
// `authenticate` interceptors ran `onAfter` as a success and never saw `onError` or `onFailure`,
// even though the public promise rejected.  The base branch fired both.
test('a certification failure reaches the authenticate operation hooks', async () => {
  const {deliver, dispatcher, metaTree} =
    createMetaTree({reportSignIn: true, authResults: {token: {uid: 'u'}}});
  await deliver(null);
  const log = [];
  dispatcher.intercept('certify', {
    onBefore: op => op.operand ? Promise.reject(new Error('cannot certify')) : undefined
  });
  dispatcher.intercept('authenticate', {
    onError: () => {log.push('onError'); return false;},
    onFailure: () => {log.push('onFailure');}
  });

  const authenticated = race(metaTree.authenticate('token'));
  await Promise.resolve();
  Promise.resolve(deliver({uid: 'u'})).catch(() => undefined);

  const error = await authenticated;
  // onFailure callbacks are dispatched on a timeout.
  await new Promise(resolve => {setTimeout(resolve, 0);});

  assert.equal(error.message, 'cannot certify');
  assert.deepEqual(
    log, ['onError', 'onFailure'], 'the operation never saw the certification failure');
  assert.equal(metaTree.root.user, null);
});

// The delivery cutoff, not just the drain, is what keeps a predecessor's certification out of a
// call's result:  a callback delivered before the call can still take its turn after the call has
// registered its collector, and attributing that turn would report a stranger's failure.  The
// failing certification is the last one here, so nothing later can mask it.
test('a certification delivered before a call stays out of its result', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree({authResults: {token: {uid: 'mine'}}});
  await deliver(null);
  let releaseFirst;
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (!op.operand) return;
      if (op.operand.uid === 'first') return new Promise(resolve => {releaseFirst = resolve;});
      if (op.operand.uid === 'second') return Promise.reject(new Error('second failed'));
    }
  });

  // Both arrive before any call exists:  'first' parks and 'second' queues behind it.
  const first = Promise.resolve(deliver({uid: 'first'})).catch(() => undefined);
  const second = Promise.resolve(deliver({uid: 'second'})).catch(() => undefined);
  await drain();

  // The call registers its collector, then waits out both.  'second' fails during that wait.
  const authenticated = race(metaTree.authenticate('token'));
  await drain();
  releaseFirst();
  await Promise.all([first, second]);

  assert.equal(await authenticated, 'resolved', 'reported a predecessor\'s failure');
});

// pkaminski:  a rejected candidate's failure has to survive the cleanup notification whatever it
// is, not only when it carries the AUTH_REJECTED code.  Here the candidate's own onAfter throws and
// the sign-out's real null callback used to clear that error, so the call resolved successfully
// on a candidate its own interceptor had refused.
test('a hook failure survives the cleanup notification of the rejection it caused', async () => {
  const {dispatcher, metaTree} = createMetaTree({
    reportSignIn: true, reportSignOut: true, authResults: {token: {uid: 'candidate'}}
  });
  await deliverInitialSignOut(metaTree);
  dispatcher.intercept('certify', {
    onBefore: op => op.operand ? false : undefined,
    onAfter: op => {
      if (op.operand) throw new Error('after hook failed');
    }
  });

  const error = await race(metaTree.authenticate('token'));

  assert.equal(error.message, 'after hook failed', 'the cleanup notification buried the failure');
  assert.equal(metaTree.root.user, null, 'published a rejected candidate');
});

// pkaminski:  a callback delivered before the call issued its request cannot be its answer, which
// is a different boundary from the RPC's response.  A background candidate rejected while the call
// is still draining used to be reported as that call's own outcome.
test('a background rejection while a call drains is not the call\'s own', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree({
    reportSignOut: true, authResults: {token: {uid: 'mine'}}
  });
  await deliver(null);
  let releasePaused;
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (!op.operand) return;
      if (op.operand.uid === 'paused') return new Promise(resolve => {releasePaused = resolve;});
      // Rejecting this candidate signs it out internally and raises AUTH_REJECTED.
      if (op.operand.uid === 'rejected') return false;
    }
  });

  // A background certification parks, keeping the chain busy.
  const paused = Promise.resolve(deliver({uid: 'paused'})).catch(() => undefined);
  await drain();

  // The call is issued but can't start yet, and another background candidate is refused meanwhile.
  const authenticated = race(metaTree.authenticate('token'));
  await Promise.resolve();
  const rejected = Promise.resolve(deliver({uid: 'rejected'})).catch(() => undefined);
  await drain();

  releasePaused();
  await Promise.all([paused, rejected]);
  Promise.resolve(deliver({uid: 'mine'})).catch(() => undefined);

  assert.equal(await authenticated, 'resolved', 'reported a background rejection as its own');
  assert.equal(metaTree.root.userid, 'mine');
});

// pkaminski:  the call must finish on the certification result as it stood when its RPC settled.
// The failing callback arrives while the call's *own* certification is still pending, so the window
// can't have closed yet;  that's the interval a drain-until-quiet misses.
test('a background failure after settlement does not fail the call', async () => {
  const {deliver, dispatcher, metaTree} = createMetaTree({authResults: {token: {uid: 'mine'}}});
  await deliver(null);
  let releaseMine;
  dispatcher.intercept('certify', {
    onBefore: op => {
      if (!op.operand) return;
      if (op.operand.uid === 'mine') return new Promise(resolve => {releaseMine = resolve;});
      if (op.operand.uid === 'late') return Promise.reject(new Error('late background failure'));
    }
  });

  const authenticated = race(metaTree.authenticate('token'));
  await Promise.resolve();
  // The call's own answer arrives and parks in its interceptor;  its RPC settles meanwhile.
  const mine = Promise.resolve(deliver({uid: 'mine'})).catch(() => undefined);
  await drain();
  // A later background candidate fails while this call's own certification is still pending.
  const late = Promise.resolve(deliver({uid: 'late'})).catch(() => undefined);
  await drain();

  releaseMine();
  await Promise.all([mine, late]);

  assert.equal(await authenticated, 'resolved', 'a later background failure failed the call');
});

// pkaminski gh-4033197718:  waiting for the previous certification tail doesn't wait for the
// previous auth operation, so both RPCs go out.  The queue has to cover the whole operation.
test('a second auth call does not start until the first operation finishes', async () => {
  const {deliver, dispatcher, metaTree, authCalls, resolveAuth} =
    createMetaTree({withholdAuth: true});
  await deliver(null);
  const log = [];
  dispatcher.intercept('authenticate', {onBefore: op => {log.push(`before ${op.operand}`);}});

  const first = settle(metaTree.authenticate('token-a'));
  const second = settle(metaTree.authenticate('token-b'));
  await drain();

  assert.deepEqual(authCalls, ['token-a'], 'sent the second RPC before the first finished');
  assert.deepEqual(log, ['before token-a'], 'ran the second call\'s interceptors early');

  resolveAuth('token-a');
  Promise.resolve(deliver({uid: 'a'})).catch(() => undefined);
  assert.equal(await race(first), 'resolved');
  await drain();
  resolveAuth('token-b');
  Promise.resolve(deliver({uid: 'b'})).catch(() => undefined);

  assert.equal(await race(second), 'resolved');
  assert.deepEqual(authCalls, ['token-a', 'token-b']);
});
