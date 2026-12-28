// Minimal in-memory IndexedDB test double implementing only the operations
// used by packages/world-client/src/sync/storage.js and the v1 legacy adapter. Transactions apply to
// cloned working state and commit atomically or discard on abort.
function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function abortError(message = 'transaction aborted') {
  const error = Error(message)
  error.name = 'AbortError'
  return error
}

function constraintError() {
  const error = Error('ConstraintError')
  error.name = 'ConstraintError'
  return error
}

function nameList(names) {
  return {
    contains(name) {
      return names.includes(name)
    },
  }
}

export function createFakeIndexedDB() {
  const databases = new Map()

  function open(name, version = 1) {
    const request = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null }
    setTimeout(() => {
      let record = databases.get(name)
      const needsUpgrade = !record || record.version < version
      if (!record) {
        record = {
          version: 0,
          schemas: new Map(),
          data: new Map(),
          writeTail: Promise.resolve(),
        }
        databases.set(name, record)
      }
      request.result = makeDatabase(record)
      if (needsUpgrade) {
        request.result._upgrading = true
        record.version = version
        request.onupgradeneeded?.()
        request.result._upgrading = false
      }
      request.onsuccess?.()
    }, 0)
    return request
  }

  function makeDatabase(record) {
    const db = {
      name: record.name,
      version: record.version,
      _record: record,
      onversionchange: null,
      objectStoreNames: {
        contains(name) {
          return record.schemas.has(name)
        },
      },
      createObjectStore(storeName, options = {}) {
        if (record.schemas.has(storeName)) throw Error('store exists')
        record.schemas.set(storeName, {
          keyPath: options.keyPath ?? null,
          autoIncrement: options.autoIncrement === true,
          nextKey: 1,
        })
        if (!record.data.has(storeName)) record.data.set(storeName, new Map())
        return { name: storeName }
      },
      transaction(storeNames, mode = 'readonly') {
        const list = Array.isArray(storeNames) ? storeNames : [storeNames]
        return new FakeTransaction(record, list, mode)
      },
      close() {},
    }
    return db
  }

  class FakeTransaction {
    constructor(record, storeNames, mode) {
      this.record = record
      this.storeNames = storeNames
      this.mode = mode
      this.aborted = false
      this.error = null
      this.pending = 0
      this.finished = false
      this.working = new Map()
      if (mode === 'readwrite') {
        this.ready = record.writeTail || Promise.resolve()
        let release
        record.writeTail = new Promise((resolve) => {
          release = resolve
        })
        this._release = release
      } else {
        this.ready = Promise.resolve()
        this._release = () => {}
      }
      for (const name of storeNames) {
        if (!record.schemas.has(name)) throw Error('missing store ' + name)
      }
      // Snapshot the committed data when this transaction actually starts.
      this.ready.then(() => {
        for (const name of storeNames) {
          const data = record.data.get(name) ?? new Map()
          this.working.set(
            name,
            new Map([...data].map(([k, v]) => [k, clone(v)])),
          )
        }
      })
      this.timer = null
      this.oncomplete = null
      this.onabort = null
      this.onerror = null
    }

    objectStore(storeName) {
      if (!this.storeNames.includes(storeName)) throw Error('store not in tx')
      if (this.finished || this.aborted) throw Error('transaction inactive')
      return new FakeObjectStore(this, storeName)
    }

    _schedule(request, operation) {
      this.pending++
      if (this.timer) clearTimeout(this.timer)
      this.ready.then(() => {
        setTimeout(() => {
          if (this.aborted) {
            this.pending--
            return
          }
          try {
            const result = operation()
            request.result = result
            request.onsuccess?.()
          } catch (error) {
            request.error = error
            request.onerror?.()
            this.error = error
          }
          this.pending--
          this._maybeFinish()
        }, 0)
      })
      return request
    }

    _maybeFinish() {
      if (this.finished || this.aborted) return
      if (this.pending > 0) return
      if (this.timer) clearTimeout(this.timer)
      this.timer = setTimeout(() => {
        if (this.finished || this.aborted || this.pending > 0) return
        if (this.error) {
          this.abort(this.error)
          return
        }
        for (const [name, data] of this.working)
          this.record.data.set(name, data)
        this.finished = true
        this._release()
        this.oncomplete?.()
      }, 0)
    }

    abort(error) {
      if (this.finished || this.aborted) return
      this.aborted = true
      if (this.timer) clearTimeout(this.timer)
      this.error = error || this.error || abortError()
      this._release()
      setTimeout(() => {
        this.onabort?.()
      }, 0)
    }
  }

  class FakeObjectStore {
    constructor(tx, name) {
      this.tx = tx
      this.name = name
      this.schema = tx.record.schemas.get(name)
      this.dbRecord = tx.record
    }

    _data() {
      return this.tx.working.get(this.name)
    }

    get(key) {
      const request = { result: undefined, error: null, onsuccess: null, onerror: null }
      return this.tx._schedule(request, () => clone(this._data().get(key)))
    }

    getAll() {
      const request = { result: undefined, error: null, onsuccess: null, onerror: null }
      return this.tx._schedule(request, () =>
        [...this._data().values()].map((v) => clone(v)),
      )
    }

    _keyFor(value, explicitKey, add) {
      const keyPath = this.schema.keyPath
      let key = explicitKey
      if (key === undefined && keyPath) key = value?.[keyPath]
      if (key === undefined && this.schema.autoIncrement) {
        key = this.dbRecord.schemas.get(this.name).nextKey++
        if (keyPath && value && typeof value === 'object') value[keyPath] = key
      }
      if (key === undefined) throw Error('missing key')
      return key
    }

    put(value, explicitKey) {
      const request = { result: undefined, error: null, onsuccess: null, onerror: null }
      return this.tx._schedule(request, () => {
        if (this.tx.mode !== 'readwrite') throw Error('readonly')
        const copy = clone(value)
        const key = this._keyFor(copy, explicitKey, false)
        this._data().set(key, copy)
        return key
      })
    }

    add(value, explicitKey) {
      const request = { result: undefined, error: null, onsuccess: null, onerror: null }
      return this.tx._schedule(request, () => {
        if (this.tx.mode !== 'readwrite') throw Error('readonly')
        const copy = clone(value)
        const key = this._keyFor(copy, explicitKey, true)
        if (this._data().has(key)) throw constraintError()
        this._data().set(key, copy)
        return key
      })
    }

    delete(key) {
      const request = { result: undefined, error: null, onsuccess: null, onerror: null }
      return this.tx._schedule(request, () => {
        if (this.tx.mode !== 'readwrite') throw Error('readonly')
        this._data().delete(key)
        return undefined
      })
    }
  }

  return {
    open,
    _databases: databases,
  }
}
