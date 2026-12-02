import {afterEach, beforeEach, mock, test} from 'node:test';
import assert from 'node:assert/strict';
import Vue from 'vue';

import Tree, {
  checkUpdateHasOnlyDescendantsWithNoOverlap, relativizePaths, toFirebaseJson
} from './Tree.js';

let context;

beforeEach(() => {
  context = {
    rootUrl: 'https://example.firebaseio.com',
    bridge: {on: mock.fn(), off: mock.fn()},
    dispatcher: {clearReady: mock.fn(), markReady: mock.fn(), retry: mock.fn()},
    truss: {}
  };
  context.tree = new Tree(
    context.truss, context.rootUrl, context.bridge, context.dispatcher);
  context.tree.init([]);
});

afterEach(() => {
  context.tree.destroy();
  mock.reset();
  context = undefined;
});

test('checkUpdateHasOnlyDescendantsWithNoOverlap', () => {
  let updates;

  updates = {'/foo': 1};
  checkUpdateHasOnlyDescendantsWithNoOverlap('/foo', updates);

  updates = {'/': 1};
  checkUpdateHasOnlyDescendantsWithNoOverlap('/', updates);

  updates = {'/foo/bar': 1, '/foo/baz/qux': 2};
  checkUpdateHasOnlyDescendantsWithNoOverlap('/foo', updates);

  updates = {'/foo/bar': 1, '/foo/baz/qux': 2};
  checkUpdateHasOnlyDescendantsWithNoOverlap('/', updates);

  updates = {'foo': 1, 'bar': 2};
  checkUpdateHasOnlyDescendantsWithNoOverlap('/foo', updates);
  assert.deepEqual(updates, {'/foo/foo': 1, '/foo/bar': 2});

  updates = {'foo': 1, 'bar': 2};
  checkUpdateHasOnlyDescendantsWithNoOverlap('/', updates);
  assert.deepEqual(updates, {'/foo': 1, '/bar': 2});

  assert.throws(() => {
    checkUpdateHasOnlyDescendantsWithNoOverlap('/foo', {'bar/baz': 1});
  }, {message: /absolute/});

  assert.throws(() => {
    checkUpdateHasOnlyDescendantsWithNoOverlap('/foo', {'/bar': 1});
  }, {message: /descendant/});

  assert.throws(() => {
    checkUpdateHasOnlyDescendantsWithNoOverlap('/foo', {'/': 1});
  }, {message: /descendant/});

  assert.throws(() => {
    checkUpdateHasOnlyDescendantsWithNoOverlap('/foo/bar', {'/foo/baz': 1});
  }, {message: /descendant/});

  assert.throws(() => {
    checkUpdateHasOnlyDescendantsWithNoOverlap('/foo', {'bar/baz': 1});
  }, {message: /absolute/});

  assert.throws(() => {
    checkUpdateHasOnlyDescendantsWithNoOverlap('/foo', {'/foo': 1, '/foo/bar': 2});
  }, {message: /overlap/});

  assert.throws(() => {
    checkUpdateHasOnlyDescendantsWithNoOverlap('/foo', {'/foo/bar': 1, '/foo/bar/baz': 2});
  }, {message: /overlap/});

  assert.throws(() => {
    checkUpdateHasOnlyDescendantsWithNoOverlap('/foo', {'/foo/bar': 1, 'bar': 2});
  }, {message: /overlap/});

  checkUpdateHasOnlyDescendantsWithNoOverlap('/foo', {'/foo/bar': 1, '/foo/barz': 2});
});

test('relativizePaths', () => {
  let updates;

  updates = {'/foo': 1};
  relativizePaths('/foo', updates);
  assert.deepEqual(updates, {'': 1});

  updates = {'/': 1};
  relativizePaths('/', updates);
  assert.deepEqual(updates, {'': 1});

  updates = {'/foo/bar': 1, '/foo/baz/qux': 2};
  relativizePaths('/foo', updates);
  assert.deepEqual(updates, {'bar': 1, 'baz/qux': 2});

  updates = {'/foo/bar': 1, '/foo/baz/qux': 2};
  relativizePaths('/', updates);
  assert.deepEqual(updates, {'foo/bar': 1, 'foo/baz/qux': 2});
});

test('plantValue', () => {
  const tree = context.tree;

  assert.deepEqual(toFirebaseJson(tree.root), {});
  tree._plantValue('/foo', 'foo', {bar: 'x'}, tree.root, false, false, false, []);
  assert.deepEqual(toFirebaseJson(tree.root), {foo: {bar: 'x'}});
  const foo = tree.root.foo;
  tree._plantValue('/foo', 'foo', {bar: 'x', baz: 'y'}, tree.root, false, false, false, []);
  assert.equal(tree.root.foo, foo);
  assert.deepEqual(toFirebaseJson(tree.root), {foo: {bar: 'x', baz: 'y'}});
  tree._plantValue('/foo/qux', 'qux', 'z', foo, false, false, false, []);
  assert.equal(tree.root.foo, foo);
  assert.deepEqual(toFirebaseJson(tree.root), {foo: {bar: 'x', baz: 'y', qux: 'z'}});
  tree._plantValue('/foo', 'foo', {bar: 'x'}, tree.root, false, false, false, []);
  assert.equal(tree.root.foo, foo);
  assert.deepEqual(toFirebaseJson(tree.root), {foo: {bar: 'x'}});
  tree._plantValue('/foo', 'foo', {bar: {qux: 'y'}}, tree.root, false, false, false, []);
  assert.deepEqual(toFirebaseJson(tree.root), {foo: {bar: {qux: 'y'}}});
});

// Vue calls a child prop's default while observation is paused. Let Vue return normally
// before rethrowing a failure so its observation flag is restored for the next snapshot.
function inChildPropDefault(callback) {
  let error;
  const parent = new Vue();
  const Child = Vue.extend({props: {
    label: {type: String, default() {
      try {callback();} catch (e) {error = e;}
      return 'ready';
    }}
  }});
  const child = new Child({parent});
  child.$destroy();
  parent.$destroy();
  if (error) throw error;
}

test('reject an unobserved model on attachment and retry after observation resumes', () => {
  const tree = context.tree;
  const receive = value => tree._integrateSnapshot({
    path: '/response', key: 'response', exists: true, value
  });
  const expected = {
    message: 'Unobserved model at /response',
    extra: {firetrussBinding: {
      modelObserved: false, dataObserved: false, parentDataObserved: true,
      observingNewObjects: false
    }}
  };

  assert.throws(() => inChildPropDefault(() => receive({})), expected);
  assert.ok(!Object.hasOwn(tree.root, 'response'));

  receive('pending');
  const binding = Object.getOwnPropertyDescriptor(tree.root, 'response');
  assert.throws(() => inChildPropDefault(() => receive({_lease: {expiry: 1}})), expected);
  assert.equal(tree.root.response, 'pending');
  assert.deepEqual(Object.getOwnPropertyDescriptor(tree.root, 'response'), binding);

  receive({_lease: {expiry: 2}});
  assert.equal(tree.root.response._lease.expiry, 2);
});

test('reject an unobserved root and create a fresh one on the next access', () => {
  const tree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
  try {
    assert.throws(() => inChildPropDefault(() => tree.root), {
      message: 'Unobserved model at /',
      extra: {firetrussBinding: {
        modelObserved: false, dataObserved: false, parentDataObserved: true,
        observingNewObjects: false
      }}
    });
    assert.equal(tree._vue.$data.$root, undefined);
    assert.equal(tree.root.__ob__.value, tree.root);
  } finally {
    tree.destroy();
  }
});

test('require an observer on the separate Firebase data of an already observed model', () => {
  let earlyModel;
  let created = 0;
  class Bucket {
    static get $trussMount() {return {path: '/bucket', keysUnsafe: true, placeholder: false};}
    constructor() {if (earlyModel) return earlyModel;}
    created() {created++;}
  }
  const tree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
  tree.init([Bucket]);
  const vm = new Vue({data: {model: new Bucket()}});
  earlyModel = vm.model;
  const receive = () => tree._integrateSnapshot({
    path: '/bucket', key: 'bucket', exists: true, value: {count: 42}
  });
  try {
    assert.throws(() => inChildPropDefault(receive), {
      message: 'Unobserved model data at /bucket',
      extra: {firetrussBinding: {
        modelObserved: true, dataObserved: false, parentDataObserved: true,
        observingNewObjects: false
      }}
    });
    assert.ok(!Object.hasOwn(tree.root, 'bucket'));
    assert.equal(earlyModel.$destroyed, true);
    assert.equal(created, 0);
    earlyModel = undefined;
    receive();
    assert.equal(tree.root.bucket.$data.count, 42);
    assert.equal(created, 1);
  } finally {
    vm.$destroy();
    tree.destroy();
  }
});

test('detect a refused Firebase property even when its model is observed', () => {
  const tree = context.tree;
  const receive = value => tree._integrateSnapshot({
    path: '/response', key: 'response', exists: true, value
  });
  receive({});
  // Vue refuses to add new keys to an active component's root data object.
  const vm = new Vue({data: tree.root.response});
  try {
    assert.throws(() => receive({count: 42}), {
      message: 'Unbound property at /response: count',
      extra: {firetrussBinding: {
        afterVueSet: true, dataObserved: true, parentDataObserved: true, observingNewObjects: true,
        propertyExists: false, hasGetter: false, hasSetter: false
      }}
    });
    assert.ok(!Object.hasOwn(tree.root.response, 'count'));
  } finally {
    vm.$destroy();
  }
  receive({count: 42});
  assert.equal(tree.root.response.count, 42);
});

test('preserve an existing unbound property when reporting the conflict', () => {
  const tree = context.tree;
  tree.root.existing = 7;
  assert.throws(() => tree._integrateSnapshot({
    path: '/existing', key: 'existing', exists: true, value: 8
  }), {
    message: 'Unbound property at /: existing',
    extra: {firetrussBinding: {
      afterVueSet: false, dataObserved: true, parentDataObserved: false,
      observingNewObjects: true, propertyExists: true, hasGetter: false, hasSetter: false
    }}
  });
  assert.equal(tree.root.existing, 7);
});

test('prune', () => {
  const tree = context.tree;

  tree._plantValue('/foo', 'foo', {bar: 'x'}, tree.root, false, false, false, []);
  tree._prune('/foo');
  assert.deepEqual(toFirebaseJson(tree.root), {});

  tree._plantValue('/foo', 'foo', {bar: 'x'}, tree.root, false, false, false, []);
  tree._prune('/foo/bar');
  assert.deepEqual(toFirebaseJson(tree.root), {});

  tree._plantValue('/foo', 'foo', {bar: 'x', baz: 'y'}, tree.root, false, false, false, []);
  tree._prune('/foo/bar');
  assert.deepEqual(toFirebaseJson(tree.root), {foo: {baz: 'y'}});

  tree._plantValue('/foo', 'foo', {bar: 'x', baz: {qux: 'y'}}, tree.root, false, false, false, []);
  tree._prune('/foo/baz/qux');
  assert.deepEqual(toFirebaseJson(tree.root), {foo: {bar: 'x'}});
});
