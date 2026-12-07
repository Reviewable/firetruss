import {afterEach, beforeEach, mock, test} from 'node:test';
import assert from 'node:assert/strict';
import Vue from 'vue';

import Reference from './Reference.js';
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

test('failed snapshot construction restores replaced slots and discards new models', async t => {
  const tree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
  t.after(() => tree.destroy());
  const failure = new Error('model constructor failed');
  const created = [];
  const disposed = [];
  let attempts = 0;

  class Parent {
    static get $trussMount() {return {path: '/parent', placeholder: false, hidden: true};}
    created() {created.push('parent');}
  }
  class FirstChild {
    static get $trussMount() {return {path: '/parent/first', placeholder: false};}
    constructor() {this.$on('hook:destroyed', () => disposed.push(this));}
    created() {created.push('first');}
  }
  class SecondChild {
    static get $trussMount() {return {path: '/parent/second', placeholder: false};}
    constructor() {
      attempts++;
      if (attempts === 1) throw failure;
    }

    created() {created.push('second');}
  }

  tree.init([Parent, FirstChild, SecondChild]);
  const parent = new Reference(tree, '/parent');
  tree._coupler.couple('/parent', {});
  const deliver = context.bridge.on.mock.calls[0].arguments[4];
  const receiver = context.bridge.on.mock.calls[0].arguments[6];
  deliver.call(receiver, {path: '/parent', key: 'parent', exists: true, value: 23});
  const originalDescriptor = Object.getOwnPropertyDescriptor(tree.root, 'parent');
  const firstValue = parent.child('first', 'value');
  const lookup = mock.fn(() => parent.value === 23 ? undefined : firstValue.value);
  const changed = mock.fn();
  tree._vue.$watch(lookup, changed);
  const snapshot = {
    path: '/parent', key: 'parent', exists: true, value: {first: {value: 42}, second: {}}
  };

  assert.throws(() => deliver.call(receiver, snapshot), error => error === failure);
  assert.equal(parent.value, 23);
  assert.deepEqual(Object.getOwnPropertyDescriptor(tree.root, 'parent'), originalDescriptor);
  assert.deepEqual(created, []);
  assert.equal(disposed.length, 1);
  assert.equal(disposed[0].$destroyed, true);
  await Vue.nextTick();
  assert.equal(lookup.mock.callCount(), 2);
  assert.equal(lookup.mock.calls.at(-1).error, undefined);
  assert.equal(lookup.mock.calls.at(-1).result, undefined);

  const retry = {...snapshot, value: {first: {value: 42}, second: {retry: true}}};
  deliver.call(receiver, retry);
  assert.equal(attempts, 2);
  assert.notEqual(parent.value.first, disposed[0]);
  assert.equal(parent.value.second.retry, true);
  assert.deepEqual(created, ['parent', 'first', 'second']);
  await Vue.nextTick();
  assert.deepEqual(changed.mock.calls[0].arguments, [42, undefined]);
});

test('failed beforeCreate removes the new slot and preserves the original exception', async t => {
  const tree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
  t.after(() => tree.destroy());
  const failure = new Error('beforeCreate failed');
  const cleanupFailure = new Error('cleanup failed');
  const disposal = mock.fn();
  let fail = true;

  class Foo {
    static get $trussMount() {return {path: '/foo', local: true, placeholder: false};}
    beforeCreate() {
      this.$on('hook:destroyed', () => {throw cleanupFailure;});
      this.$on('hook:destroyed', disposal);
      if (fail) throw failure;
    }
  }

  tree.init([Foo]);
  const foo = new Reference(tree, '/foo');
  assert.throws(() => foo.set({bar: 'ready'}), error => error === failure);
  assert.equal(Object.hasOwn(tree.root, 'foo'), false);
  assert.equal(foo.child('bar').value, undefined);
  assert.equal(disposal.mock.callCount(), 1);
  assert.deepEqual(failure.extra.firetrussCleanupErrors, [cleanupFailure]);
  fail = false;
  await foo.set({bar: 'ready'});
  assert.equal(foo.child('bar').value, 'ready');
});

test('caught nested construction restores the enclosing constructor context', async t => {
  const tree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
  t.after(() => tree.destroy());
  const failure = Object.freeze(new Error('nested constructor failed'));
  const nested = new Reference(tree, '/nested');

  class Outer {
    static get $trussMount() {return {path: '/outer', local: true, placeholder: false};}
    constructor() {
      assert.throws(() => nested.set({}), error => error === failure);
      assert.equal(this.$parent, tree.root);
      assert.equal(this.$path, '/outer');
    }
  }
  class Nested {
    static get $trussMount() {return {path: '/nested', local: true, placeholder: false};}
    constructor() {throw failure;}
  }

  tree.init([Outer, Nested]);
  await new Reference(tree, '/outer').set({});
  assert.equal(Object.hasOwn(tree.root, 'nested'), false);
});

test('an aborted optimistic update leaves earlier snapshots eligible to apply', t => {
  const tree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
  t.after(() => tree.destroy());
  const failure = new Error('model constructor failed');

  class Fails {
    static get $trussMount() {return {path: '/second', placeholder: false};}
    constructor() {throw failure;}
  }

  tree.init([Fails]);
  tree._coupler.couple('/', {});
  const root = new Reference(tree, '/');
  assert.throws(() => root.update({first: {value: 1}, second: {}}), error => error === failure);
  assert.equal(Object.hasOwn(tree.root, 'first'), false);
  assert.equal(Object.hasOwn(tree.root, 'second'), false);
  tree._integrateSnapshot({
    path: '/first', key: 'first', exists: true, value: {value: 2}, writeSerial: 0
  });
  assert.equal(root.child('first', 'value').value, 2);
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
