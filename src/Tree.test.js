import {afterEach, beforeEach, mock, test} from 'node:test';
import assert from 'node:assert/strict';
import _ from 'lodash';

/* global globalThis */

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

function mockFatalReport(t) {
  const report = mock.fn();
  const originalReport = Object.getOwnPropertyDescriptor(globalThis, 'reportError');
  Object.defineProperty(globalThis, 'reportError', {configurable: true, value: report});
  t.after(() => {
    if (originalReport) Object.defineProperty(globalThis, 'reportError', originalReport);
    else delete globalThis.reportError;
  });
  return report;
}

test('model construction is reported as fatal even when the caller catches it', t => {
  const report = mockFatalReport(t);
  const failure = new Error('Canceled');
  const hookFailure = Object.freeze(new Error('beforeCreate failed'));

  class Model {
    static get $trussMount() {return {path: '/model', local: true, placeholder: false};}
  }
  class ThrowsInConstructor extends Model {
    constructor() {
      super();
      throw failure;
    }
  }
  class ThrowsInBeforeCreate extends Model {
    beforeCreate() {throw hookFailure;}
  }

  for (const [ModelClass, expected] of [
    [ThrowsInConstructor, failure], [ThrowsInBeforeCreate, hookFailure]
  ]) {
    const tree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
    try {
      tree.init([ModelClass]);
      const ref = new Reference(tree, '/model');
      assert.throws(() => ref.set({child: true}), error => error === expected);
    } finally {
      tree.destroy();
    }
  }
  assert.equal(report.mock.callCount(), 2);
  for (const [index, {arguments: [fatal]}] of report.mock.calls.entries()) {
    assert.match(fatal.message, /Failed to create Firetruss model at \/model/);
    assert.equal(fatal.cause, [failure, hookFailure][index]);
  }
});

test('Vue observation failures are reported as fatal for root and child models', t => {
  const report = mockFatalReport(t);
  const failure = new Error('array item could not be observed');
  class Model {
    constructor() {
      this.items = [];
      Object.defineProperty(this.items, '0', {get() {throw failure;}});
    }
  }
  class Root extends Model {}
  class Child extends Model {
    static get $trussMount() {return {path: '/model', local: true, placeholder: false};}
  }

  const rootTree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
  const childTree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
  t.after(() => {
    rootTree.destroy();
    childTree.destroy();
  });
  childTree.init([Child]);

  assert.throws(() => rootTree.init({'/': Root}), error => error === failure);
  assert.throws(
    () => new Reference(childTree, '/model').set({child: true}), error => error === failure);
  assert.deepEqual(_.map(report.mock.calls, ({arguments: [error]}) => error.message), [
    'Failed to create Firetruss model at /', 'Failed to create Firetruss model at /model'
  ]);
  for (const {arguments: [fatal]} of report.mock.calls) assert.equal(fatal.cause, failure);
  assert.throws(() => {childTree.root.model = null;}, {trussCode: 'firebase_overwrite'});
});

test('a caught nested constructor failure still reports a fatal error', async t => {
  const report = mockFatalReport(t);
  const tree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
  t.after(() => tree.destroy());
  const failure = new Error('inner constructor failed');
  const inner = new Reference(tree, '/inner');
  class Outer {
    static get $trussMount() {return {path: '/outer', local: true, placeholder: false};}
    constructor() {
      assert.throws(() => inner.set({child: true}), error => error === failure);
    }
  }
  class Inner {
    static get $trussMount() {return {path: '/inner', local: true, placeholder: false};}
    constructor() {throw failure;}
  }
  tree.init([Outer, Inner]);
  await new Reference(tree, '/outer').set({child: true});
  assert.equal(report.mock.callCount(), 1);
  const [fatal] = report.mock.calls[0].arguments;
  assert.equal(fatal.message, 'Failed to create Firetruss model at /inner');
  assert.equal(fatal.cause, failure);
});

test('nested beforeCreate uses the inner model reference', async t => {
  const report = mockFatalReport(t);
  const truss = {};
  const tree = new Tree(truss, context.rootUrl, context.bridge, context.dispatcher);
  truss._tree = tree;
  t.after(() => tree.destroy());
  const outer = new Reference(tree, '/outer');
  const inner = new Reference(tree, '/inner');

  class Outer {
    static get $trussMount() {return {path: '/outer', local: true, placeholder: false};}
    constructor() {
      inner.set({x: 1});
      this.pathAfterInner = this.$path;
    }
  }
  class Inner {
    static get $trussMount() {return {path: '/inner', local: true, placeholder: false};}
    beforeCreate() {this.initialRef = this.$ref;}
  }
  tree.init([Outer, Inner]);
  await outer.set({x: 2});
  assert.equal(outer.value.pathAfterInner, '/outer');
  assert.equal(inner.value.initialRef.path, '/inner');
  await inner.value.$set({x: 3});
  assert.equal(inner.value.x, 3);
  assert.equal(outer.value.x, 2);
  assert.equal(report.mock.callCount(), 0);
});

test('beforeCreate leaves mount variables absent on other models', async t => {
  const tree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
  t.after(() => tree.destroy());
  const inner = new Reference(tree, '/inner');
  const outer = new Reference(tree, '/outer/abc');

  class Model {
    static get $trussMount() {
      return [
        {path: '/inner', local: true, placeholder: false}, {path: '/outer/$id', local: true}
      ];
    }

    constructor() {this.idInConstructor = this.$id;}

    beforeCreate() {
      this.idInHook = this.$id;
      if (this.$path === '/outer/abc') this.innerIdInHook = inner.value.$id;
    }
  }
  tree.init([Model]);
  await inner.set({x: 1});
  await outer.set({x: 2});
  assert.equal(outer.value.idInConstructor, 'abc');
  assert.equal(outer.value.idInHook, 'abc');
  assert.equal(outer.value.innerIdInHook, undefined);
});

test('a created hook that interrupts initialization reports a fatal error', t => {
  const report = mockFatalReport(t);
  const tree = new Tree(context.truss, context.rootUrl, context.bridge, context.dispatcher);
  t.after(() => tree.destroy());
  const failure = new Error('created failed');
  class Model {
    static get $trussMount() {return {path: '/model', local: true, placeholder: false};}
    get doubled() {return this.x * 2;}
    created() {throw failure;}
  }
  tree.init([Model]);
  const ref = new Reference(tree, '/model');
  assert.throws(() => ref.set({x: 2}), error => error === failure);
  assert.equal(ref.value.x, 2);
  assert.equal(ref.value.doubled, undefined);
  assert.equal(report.mock.callCount(), 1);
  const [fatal] = report.mock.calls[0].arguments;
  assert.equal(fatal.message, 'Failed to create Firetruss model at /model');
  assert.equal(fatal.cause, failure);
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
