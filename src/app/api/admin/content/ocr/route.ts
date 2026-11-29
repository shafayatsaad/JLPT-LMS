import { spawn } from "node:child_process";
import { hasStaffMfaAssurance } from "@/lib/auth";
import { isSameOriginRequest } from "@/lib/auth-step-up";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return json(403, { error: "Request origin rejected" });
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 13 * 1024 * 1024) return json(413, { error: "OCR accepts one PNG page preview up to 12 MB" });

  const supabase = await createSupabaseServerClient();
  if (!supabase) return json(503, { error: "Authentication is unavailable" });
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return json(401, { error: "Sign in with an authorized staff account" });
  const { data: roleRows, error: roleError } = await supabase.from("user_roles").select("role").eq("user_id", user.id);
  if (roleError || !roleRows?.some((row) => ["content_editor", "admin"].includes(row.role))) {
    return json(403, { error: "Content editor access is required" });
  }
  if (!(await hasStaffMfaAssurance(supabase))) return json(403, { error: "Complete staff verification before using source tools" });

  let image: FormDataEntryValue | null;
  try { image = (await request.formData()).get("image"); }
  catch { return json(400, { error: "Select a rendered PDF page first" }); }
  if (!(image instanceof File) || image.type !== "image/png" || image.size < 1 || image.size > 12 * 1024 * 1024) {
    return json(413, { error: "OCR accepts a PNG page preview up to 12 MB" });
  }

  return new Promise<Response>((resolve) => {
    const child = spawn("tesseract", ["stdin", "stdout", "-l", "jpn+eng", "--psm", "6"], { stdio: ["pipe", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let stdoutLength = 0;
    let stderrLength = 0;
    let settled = false;
    const finish = (response: Response) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(response);
    };
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      finish(json(504, { error: "OCR exceeded the 45-second page limit. Try a lower-resolution page or enter the text manually." }));
    }, 45_000);

    child.stdout.on("data", (chunk: Buffer) => {
      const remaining = 30_000 - stdoutLength;
      if (remaining > 0) {
        const kept = chunk.subarray(0, remaining);
        stdout.push(kept);
        stdoutLength += kept.length;
      }
      if (chunk.length > remaining) child.kill("SIGKILL");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const remaining = 8_000 - stderrLength;
      if (remaining > 0) {
        const kept = chunk.subarray(0, remaining);
        stderr.push(kept);
        stderrLength += kept.length;
      }
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(error.code === "ENOENT"
        ? json(503, { error: "Local OCR is available in the Docker app. Start the updated jlpt-lms-local-app container." })
        : json(500, { error: "The local OCR process could not start" }));
    });
    child.on("close", (code) => {
      if (code === 0) finish(json(200, { text: Buffer.concat(stdout).toString("utf8"), engine: "Tesseract jpn+eng", requiresHumanCorrection: true }));
      else finish(json(422, { error: "OCR could not read this page. The source page is preserved; type or correct the text manually.", detail: Buffer.concat(stderr).toString("utf8").slice(0, 500) }));
    });
    void image.arrayBuffer().then((buffer) => {
      if (!settled) child.stdin.end(Buffer.from(buffer));
    }).catch(() => {
      child.kill("SIGKILL");
      finish(json(400, { error: "Could not read the rendered page" }));
    });
  });
}
