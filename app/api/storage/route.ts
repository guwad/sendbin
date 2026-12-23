import { toService } from "../../service-proxy";

const handle = (req: Request) => toService(req, "/api/storage");
export { handle as GET, handle as POST };
