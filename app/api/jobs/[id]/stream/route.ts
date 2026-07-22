import { runEvents, type RunEvent } from "@/lib/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** SSE feed of run progress events for one job. */
export async function GET(request: Request, { params }: Params) {
  const { id: jobId } = await params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      const send = (data: unknown) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));

      const onRun = (event: RunEvent) => {
        if (event.jobId === jobId) send(event);
      };
      runEvents().on("run", onRun);

      const heartbeat = setInterval(
        () => controller.enqueue(encoder.encode(": ping\n\n")),
        15000
      );

      const cleanup = () => {
        clearInterval(heartbeat);
        runEvents().off("run", onRun);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      request.signal.addEventListener("abort", cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
