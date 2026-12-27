import {
  FreenetWsApi,
  ContractKey,
  GetRequest,
  SubscribeRequest,
  UpdateRequest,
  UpdateData,
  DeltaUpdate,
  UpdateDataType,
  DisconnectRequest,
} from '@freenetorg/freenet-stdlib'
const enc = new TextEncoder(),
  dec = new TextDecoder()
function bounded(p) {
  let timer
  return Promise.race([
    p,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Node timeout')), 15000)
    }),
  ]).finally(() => clearTimeout(timer))
}
function decode(bytes) {
  if (!bytes?.length) return []
  const state = JSON.parse(dec.decode(Uint8Array.from(bytes)))
  return state.events || state
}
// Notifications can contain either a full state or a delta. Clients also reconcile by GET.
export async function connect(url, keyString, receive, closed = () => {}) {
  let key = ContractKey.fromInstanceId(keyString)
  let api,
    opened = false,
    stopped = false
  const read = async () => {
    const reply = await bounded(api.get(new GetRequest(key, false, false)))
    if (reply.key.codePart()?.length === 32) key = reply.key
    return Uint8Array.from(reply.state)
  }
  const pull = async () => decode(await read())
  const close = () => {
    stopped = true
    api?.disconnect(new DisconnectRequest('Goodbye')).catch(() => {})
  }
  try {
    await bounded(
      new Promise((resolve, reject) => {
        api = new FreenetWsApi(
          new URL(url),
          {
            onOpen() {
              opened = true
              resolve()
            },
            onClose() {
              if (!opened) reject(Error('Node unavailable'))
              else if (!stopped) closed()
            },
            onErr(e) {
              if (!opened) reject(Error(String(e.cause)))
            },
            onContractGet() {},
            onContractPut() {},
            onContractNotFound() {},
            onContractUpdate() {},
            onDelegateResponse() {},
            onContractUpdateNotification(n) {
              try {
                const data = n.update.updateData
                if (data?.state?.length) receive(decode(data.state))
                if (data?.delta?.length) receive(decode(data.delta))
                if (!data?.state?.length && !data?.delta?.length)
                  pull().then(receive).catch(closed)
              } catch (e) {
                console.warn(e)
                closed()
              }
            },
          },
          '',
        )
      }),
    )
    const initial = await pull()
    await bounded(api.subscribe(new SubscribeRequest(key, [])))
    receive(initial)
    receive(await pull())
    return {
      read,
      pull,
      close,
      send: async (events) => {
        const data = new DeltaUpdate(
          Array.from(enc.encode(JSON.stringify(events))),
        )
        return bounded(
          api.update(
            new UpdateRequest(
              key,
              new UpdateData(UpdateDataType.DeltaUpdate, data),
            ),
          ),
        )
      },
    }
  } catch (e) {
    close()
    throw e
  }
}
