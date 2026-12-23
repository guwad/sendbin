import { toService } from "../../service-proxy";

const handle = (req: Request) => toService(req, "/api/backups");
export { handle as GET, handle as POST };
