import assert from "node:assert/strict";
import { test } from "node:test";
import { goFrom } from "../fakeRepo.ts";

const go = goFrom({
  "app/__init__.py": "",
  "app/main.py": `import os.path as p
from .store import Store, limit
import app.store as s

name = "module"

class Child(Store):
    name = "class"

    def run(self, key):
        print(name)
        self.save(key=key)
        self.other.save()
        return s.limit + p.join("a") + limit

def pick(flag):
    if flag:
        found = 1
    else:
        found = 2
    print(found)
    found = 3
    return [found for found in Store().rows]
`,
  "app/store/__init__.py": "from .base import *\nlimit = 3\n",
  "app/store/base.py": `class Store:
    def __init__(self):
        self.rows = []

    def save(self, key):
        self.rows.append(key)
`,
  "app/logging.py": "import logging\nlogging.info(1)\n",
});

test("a name in a method skips the class around it", async () => {
  assert.equal(await go("app/main.py", "print("), "app/main.py:5");
});

test("imports are followed through __init__.py", async () => {
  assert.equal(await go("app/main.py", "class Child("), "app/store/base.py:1");
  assert.equal(await go("app/main.py", "return s."), "app/store/__init__.py:2");
  assert.equal(await go("app/main.py", "import app."), "app/store/__init__.py:1");
});

test("self and a new object know their class and its parents", async () => {
  assert.equal(await go("app/main.py", "self."), "app/store/base.py:5");
  assert.equal(await go("app/main.py", "self.save("), "app/store/base.py:5");
  assert.equal(await go("app/main.py", "in Store()."), "app/store/base.py:3");
});

test("two possible values are a list, the last sure one isn't", async () => {
  assert.equal(await go("app/main.py", "print(found)\n    found = 3\n    return ["), "app/main.py:23");
  assert.equal(await go("app/main.py", "found = 2\n    print("), "some app/main.py:20 app/main.py:18 app/main.py:22");
  assert.equal(await go("app/main.py", "self.other."), "some app/store/base.py:5");
});

test("the standard library is outside, also beside a file with its name", async () => {
  assert.equal(await go("app/logging.py", "\nlogging."), "outside Python");
  assert.equal(await go("app/main.py", "+ p."), "outside Python");
});
