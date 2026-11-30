import { requireAdmin } from "@/lib/admin/auth";
import { buildSubmission } from "@/lib/admin/submission";
import { getSignup, isSignupId } from "@/lib/signups";

/**
 * GET /api/admin/clients/[id]/summary
 * One client's submitted information for the quick view panel on /admin/clients.
 * Admins only: proxy.ts answers 401 without a signed session cookie, and
 * requireAdmin() here redirects to /admin/login for anyone who isn't an admin.
 */

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(_request: Request, ctx: RouteContext<"/api/admin/clients/[id]/summary">) {
  await requireAdmin();
  const { id } = await ctx.params;
  if (!isSignupId(id)) return Response.json({ ok: false, error: "This client wasn't found." }, { status: 404, headers: NO_STORE });

  let row;
  try {
    row = await getSignup(id);
  } catch (err) {
    console.error(`[admin] Quick view for ${id} failed to load:`, err);
    return Response.json({ ok: false, error: "Couldn't load this client. Please try again." }, { status: 500, headers: NO_STORE });
  }
  if (!row) return Response.json({ ok: false, error: "This client wasn't found." }, { status: 404, headers: NO_STORE });

  return Response.json({ ok: true, client: buildSubmission(row) }, { headers: NO_STORE });
}
