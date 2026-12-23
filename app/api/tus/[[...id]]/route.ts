import { relayTus } from "../../../../service/tus-relay"

function handle(request: Request) {
  if (!process.env.HOST_DATABASE_URL) return new Response(null, {status:404})
  return relayTus(request, "http://127.0.0.1:3483")
}
export {handle as POST,handle as PATCH,handle as DELETE,handle as HEAD,handle as OPTIONS}
