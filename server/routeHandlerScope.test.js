const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;

// Every name a route handler may legitimately reference without a local binding:
// the JavaScript intrinsics, Node's globals, and the CommonJS wrapper variables.
const GLOBAL_NAMES = new Set([
  ...Object.getOwnPropertyNames(globalThis),
  ...vm.runInNewContext('Object.getOwnPropertyNames(globalThis)'),
  'require', 'module', 'exports', '__dirname', '__filename',
]);

// Finds identifiers that a route handler reads but never binds (no parameter, local,
// module-level declaration, or known global). Referencing one throws ReferenceError at
// runtime, which the handlers' catch blocks turn into an opaque 500.
const findUnboundReferences = (source) => {
  const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const problems = [];
  const handlers = [];

  traverse(ast, {
    CallExpression(p) {
      const { callee, arguments: args } = p.node;
      if (!(callee.type === 'MemberExpression' && !callee.computed)) return;
      if (!(callee.object.type === 'Identifier' && callee.object.name === 'app')) return;
      const route = `${String(callee.property.name).toUpperCase()} ${args[0] && args[0].type === 'StringLiteral' ? args[0].value : '<dynamic>'}`;
      for (const arg of args.slice(1)) {
        if (arg.type === 'ArrowFunctionExpression' || arg.type === 'FunctionExpression') handlers.push({ route, path: p.get('arguments')[args.indexOf(arg)] });
      }
    },
  });

  for (const { route, path: handler } of handlers) {
    handler.traverse({
      ReferencedIdentifier(p) {
        const name = p.node.name;
        if (GLOBAL_NAMES.has(name)) return;
        if (p.scope.getBinding(name)) return;
        problems.push(`${route} (line ${p.node.loc.start.line}) reads "${name}", which is never defined`);
      },
    });
  }
  return { handlersChecked: handlers.length, problems };
};

// The split moved most handlers out of server.js, so this check follows them into
// server/routes/. A module that is registered without one of the helpers it uses reads an
// undefined name and answers 500 on a real session; this is the static half of that guard,
// and server/memberPath.http.test.js is the live half.
const routeSources = () => {
  const routesDir = path.join(__dirname, 'routes');
  const modules = fs.existsSync(routesDir)
    ? fs.readdirSync(routesDir).filter((name) => name.endsWith('.js')).sort().map((name) => path.join(routesDir, name))
    : [];
  return [path.join(__dirname, 'server.js'), ...modules];
};

test('route handlers never reference an undefined variable', () => {
  const results = routeSources().map((file) => ({
    file: path.basename(file),
    ...findUnboundReferences(fs.readFileSync(file, 'utf8'))
  }));
  const handlersChecked = results.reduce((sum, result) => sum + result.handlersChecked, 0);
  const problems = results.flatMap((result) => result.problems.map((problem) => `${result.file}: ${problem}`));
  assert.ok(handlersChecked > 100, `expected to inspect the route handlers, found ${handlersChecked}`);
  assert.deepStrictEqual(problems, [], '\n' + problems.join('\n'));
});

test('the checker detects an unbound actor reference like the manage-user bug', () => {
  const buggy = `
    const app = require('express');
    const requireAdmin = (req, res, next) => next();
    const notify = async (payload) => payload;
    app.put('/api/admin/manage-user', requireAdmin, async (req, res) => {
      await notify({ actorName: admin.name });
    });
    app.get('/ok', (req, res) => { res.json({ by: req.authUser.name }); });
    for (const admin of []) { console.log(admin.email); }
  `;
  const { handlersChecked, problems } = findUnboundReferences(buggy);
  assert.strictEqual(handlersChecked, 2);
  assert.strictEqual(problems.length, 1);
  assert.match(problems[0], /PUT \/api\/admin\/manage-user.*"admin"/);
});

module.exports = { findUnboundReferences };
