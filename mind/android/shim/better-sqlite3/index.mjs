// Caelza Mind on Android: `better-sqlite3` answered by Node's own `node:sqlite`.
//
// xanima-server imports `better-sqlite3`, a native addon that has to be compiled
// for every Node ABI and platform. Inside the Android app nothing can be compiled,
// so the phone bundle (mind/android/pack.sh) puts this package where the addon
// would be. It covers the part of better-sqlite3's API the service uses and
// nothing more: the constructor's options, prepare / exec / pragma / transaction
// / loadExtension / close, and a statement's run / get / all / iterate.
//
// Where the two differ, this file follows better-sqlite3:
//   - an array binds its items in order, `undefined` binds NULL, a boolean 1 or 0
//   - a named-parameter object may carry keys the statement does not use
//   - a row is a plain object and a BLOB in it is a Buffer
//   - errors carry `code` as SQLite's name for it (SQLITE_BUSY, SQLITE_CONSTRAINT_UNIQUE)
//   - `fileMustExist` refuses a path that is not there
//   - `transaction(fn)` nests with savepoints and has deferred / immediate / exclusive
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

// SQLite's primary result codes, and the extended ones a caller is likely to test for.
const CODES = {
  1: "SQLITE_ERROR", 2: "SQLITE_INTERNAL", 3: "SQLITE_PERM", 4: "SQLITE_ABORT", 5: "SQLITE_BUSY",
  6: "SQLITE_LOCKED", 7: "SQLITE_NOMEM", 8: "SQLITE_READONLY", 9: "SQLITE_INTERRUPT", 10: "SQLITE_IOERR",
  11: "SQLITE_CORRUPT", 12: "SQLITE_NOTFOUND", 13: "SQLITE_FULL", 14: "SQLITE_CANTOPEN", 15: "SQLITE_PROTOCOL",
  16: "SQLITE_EMPTY", 17: "SQLITE_SCHEMA", 18: "SQLITE_TOOBIG", 19: "SQLITE_CONSTRAINT", 20: "SQLITE_MISMATCH",
  21: "SQLITE_MISUSE", 22: "SQLITE_NOLFS", 23: "SQLITE_AUTH", 24: "SQLITE_FORMAT", 25: "SQLITE_RANGE",
  26: "SQLITE_NOTADB",
  261: "SQLITE_BUSY_RECOVERY", 517: "SQLITE_BUSY_SNAPSHOT", 773: "SQLITE_BUSY_TIMEOUT",
  262: "SQLITE_LOCKED_SHAREDCACHE",
  275: "SQLITE_CONSTRAINT_CHECK", 787: "SQLITE_CONSTRAINT_FOREIGNKEY", 1299: "SQLITE_CONSTRAINT_NOTNULL",
  1555: "SQLITE_CONSTRAINT_PRIMARYKEY", 1811: "SQLITE_CONSTRAINT_TRIGGER", 2067: "SQLITE_CONSTRAINT_UNIQUE",
  2579: "SQLITE_CONSTRAINT_ROWID",
};

export class SqliteError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "SqliteError";
    this.code = code;
  }
}

/** A node:sqlite error as better-sqlite3 would have thrown it; anything else passes through. */
function translate(err) {
  if (!err || typeof err !== "object" || err.code !== "ERR_SQLITE_ERROR") return err;
  const n = Number(err.errcode);
  const out = new SqliteError(err.message, CODES[n] || CODES[n & 0xff] || "SQLITE_ERROR");
  out.errcode = n;
  out.cause = err;
  return out;
}

function guard(fn) {
  try {
    return fn();
  } catch (err) {
    throw translate(err);
  }
}

function bindable(v) {
  if (v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  return v;
}

function isNamed(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer);
}

/** better-sqlite3's bind arguments as node:sqlite takes them: the named object first, then the positional values. */
function params(args) {
  let named = null;
  const positional = [];
  for (const a of args) {
    if (Array.isArray(a)) for (const item of a) positional.push(bindable(item));
    else if (isNamed(a)) {
      named = named || {};
      for (const [k, v] of Object.entries(a)) named[k] = bindable(v);
    } else positional.push(bindable(a));
  }
  return named ? [named, ...positional] : positional;
}

/** A row as better-sqlite3 hands it over: a plain object (node:sqlite's has no prototype), BLOBs as Buffers. */
function row(r) {
  if (!r || typeof r !== "object") return r;
  const out = {};
  for (const k of Object.keys(r)) {
    const v = r[k];
    out[k] = v instanceof Uint8Array && !Buffer.isBuffer(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : v;
  }
  return out;
}

class Statement {
  constructor(db, source) {
    this.database = db;
    this.source = source;
    this._s = guard(() => db._db.prepare(source));
    if (typeof this._s.setAllowUnknownNamedParameters === "function") this._s.setAllowUnknownNamedParameters(true);
    this._bound = null;
  }

  _args(args) {
    return this._bound && args.length === 0 ? this._bound : params(args);
  }

  run(...args) {
    const r = guard(() => this._s.run(...this._args(args)));
    return { changes: Number(r.changes), lastInsertRowid: r.lastInsertRowid };
  }

  get(...args) {
    return row(guard(() => this._s.get(...this._args(args))));
  }

  all(...args) {
    return guard(() => this._s.all(...this._args(args))).map(row);
  }

  *iterate(...args) {
    const it = guard(() => this._s.iterate(...this._args(args)));
    for (;;) {
      const next = guard(() => it.next());
      if (next.done) return;
      yield row(next.value);
    }
  }

  bind(...args) {
    this._bound = params(args);
    return this;
  }
}

export default class Database {
  constructor(filename = ":memory:", options = {}) {
    const memory = filename === ":memory:" || filename === "";
    if (options.fileMustExist && !memory && !existsSync(filename)) {
      throw new SqliteError("unable to open database file", "SQLITE_CANTOPEN");
    }
    const timeout = Number.isFinite(options.timeout) ? Math.max(0, Math.floor(options.timeout)) : 5000;
    this.name = filename;
    this.readonly = !!options.readonly;
    this.memory = memory;
    this._depth = 0;
    this._db = guard(
      () => new DatabaseSync(memory ? ":memory:" : filename, { readOnly: this.readonly, allowExtension: true, timeout }),
    );
    // Older Node 22 builds have no `timeout` option; the pragma says the same.
    try {
      this._db.exec(`PRAGMA busy_timeout = ${timeout}`);
    } catch {
      // A read-only handle on a locked file: the constructor's option already applies.
    }
  }

  get open() {
    return this._db.isOpen;
  }

  get inTransaction() {
    return this._db.isOpen ? this._db.isTransaction : false;
  }

  prepare(source) {
    return new Statement(this, source);
  }

  exec(source) {
    guard(() => this._db.exec(source));
    return this;
  }

  pragma(source, options = {}) {
    const rows = guard(() => this._db.prepare(`PRAGMA ${source}`).all()).map(row);
    if (!options.simple) return rows;
    const first = rows[0];
    return first === undefined ? undefined : Object.values(first)[0];
  }

  loadExtension(path, entryPoint) {
    guard(() => (entryPoint ? this._db.loadExtension(path, entryPoint) : this._db.loadExtension(path)));
    return this;
  }

  transaction(fn) {
    if (typeof fn !== "function") throw new TypeError("Expected first argument to be a function");
    const db = this;
    const make = (begin) =>
      function wrapped(...args) {
        const nested = db._db.isTransaction;
        const point = `caelza_sp_${db._depth}`;
        db._db.exec(nested ? `SAVEPOINT ${point}` : begin);
        db._depth += 1;
        try {
          const result = fn.apply(this, args);
          db._db.exec(nested ? `RELEASE ${point}` : "COMMIT");
          return result;
        } catch (err) {
          // SQLite may have rolled the whole transaction back already (a full disk, an interrupt).
          if (db._db.isTransaction) {
            db._db.exec(nested ? `ROLLBACK TO ${point}` : "ROLLBACK");
            if (nested) db._db.exec(`RELEASE ${point}`);
          }
          throw translate(err);
        } finally {
          db._depth -= 1;
        }
      };
    const run = make("BEGIN");
    run.default = run;
    run.deferred = make("BEGIN DEFERRED");
    run.immediate = make("BEGIN IMMEDIATE");
    run.exclusive = make("BEGIN EXCLUSIVE");
    return run;
  }

  close() {
    if (this._db.isOpen) this._db.close();
    return this;
  }
}

Database.SqliteError = SqliteError;
