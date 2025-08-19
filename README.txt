# Sequencer Tool – Server.mjs Multi-line String Fix
This patch prevents the syntax error:

```
SyntaxError: Invalid or unexpected token
... server.mjs:684
    lines.push('    <track producer="A1"/>
                   ^^^^^^^^^^^^^^^^^^^^^^^
```

## Why this happens
In JavaScript, single-quoted (`'...'`) or double-quoted (`"..."`) strings **cannot span multiple lines**.
If you write:

```js
lines.push('    <track producer="A1"/>
    <track producer="A2"/>');
```

the line break ends the string early, so the next line starts with invalid code (→ SyntaxError).

## What the patch does
It scans `server.mjs` and converts **multi-line** `lines.push('...')` / `lines.push("...")`
into **template literals**:

```js
lines.push(`    <track producer="A1"/>
    <track producer="A2"/>`);
```

Template literals (backticks) support multi-line content safely.

## How to use
From your project root:
```bash
# 1) Put these files at project root (same folder that contains sequencer-api/)
# 2) Run:
node apply_patch.mjs
#  - or specify a custom path to server.mjs:
node apply_patch.mjs E:/dev/sequencer-tool/sequencer-api/server.mjs
```

If successful, you'll see:
```
[OK] Patched file saved: .../sequencer-api/server.mjs
```

> **Tip:** Commit or back up `server.mjs` before running the patch so you can revert if needed.
