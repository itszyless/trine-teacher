// Forwards a WebSocket for room :code to its Durable Object (trine-rooms worker).
export async function onRequest({ request, env, params }) {
  const code = String(params.code || '').toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{5}$/.test(code)) return new Response('Bad room code', { status: 400 });
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
  const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
  return stub.fetch(request);
}
