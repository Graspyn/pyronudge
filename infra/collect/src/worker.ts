// The Cloudflare Worker entry (spec 94c): wrangler.toml binds BUCKET (an R2 bucket) and LIMITER (rate limiting).
// All logic is in handler.ts.
import { handle, type Env } from './handler';

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, env);
  },
};
