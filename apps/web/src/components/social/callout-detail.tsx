"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2, MessageSquare } from "lucide-react";
import type { CalloutView } from "@/lib/view-types";
import type { CommentView } from "@/lib/view-types";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/components/session-provider";
import { CalloutCard, timeAgo } from "@/components/social/callout-card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export function CalloutDetail({ id }: { id: string }) {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  const calloutQuery = useQuery({
    queryKey: ["callout", id],
    queryFn: () => api<{ callout: CalloutView }>(`/api/v1/social/callouts/${id}`),
  });

  const commentsQuery = useQuery({
    queryKey: ["callout-comments", id],
    queryFn: () => api<{ comments: CommentView[] }>(`/api/v1/social/callouts/${id}/comments`),
  });

  const postComment = async () => {
    setCommentError(null);
    if (!body.trim()) return;
    setSubmitting(true);
    try {
      await api(`/api/v1/social/callouts/${id}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: body.trim() }),
      });
      setBody("");
      queryClient.invalidateQueries({ queryKey: ["callout-comments", id] });
      queryClient.invalidateQueries({ queryKey: ["callout", id] });
      toast.success("Comment posted");
    } catch (error) {
      setCommentError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  if (calloutQuery.isLoading) {
    return <div className="h-64 animate-pulse rounded-lg border border-line bg-panel" />;
  }

  if (calloutQuery.error || !calloutQuery.data) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <h1 className="text-[18px] font-semibold">Callout unavailable</h1>
        <p className="mt-2 text-[13px] text-ink-2">{errorMessage(calloutQuery.error)}</p>
        <Button asChild variant="outline" className="mt-4"><Link href="/social">Back to Social</Link></Button>
      </div>
    );
  }

  const callout = calloutQuery.data.callout;
  const comments = commentsQuery.data?.comments ?? [];

  return (
    <div className="mx-auto max-w-[760px] space-y-3">
      <Link href="/social" className="inline-flex items-center gap-1 text-[11px] text-ink-3 hover:text-ink-2">
        <ArrowLeft className="h-3 w-3" /> Social
      </Link>

      <div className="panel overflow-hidden">
        <CalloutCard
          callout={callout}
          onChanged={() => {
            queryClient.invalidateQueries({ queryKey: ["callout", id] });
            queryClient.invalidateQueries({ queryKey: ["callout-comments", id] });
          }}
        />
      </div>

      <div id="comments" className="panel overflow-hidden">
        <header className="flex h-10 items-center gap-2 border-b border-line px-3 text-[12px] font-medium text-ink-2">
          <MessageSquare className="h-3.5 w-3.5" /> Comments · {callout.comments}
        </header>

        {user ? (
          <div className="border-b border-line p-3">
            <Textarea
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder="Add context, ask a question, or challenge the thesis."
              rows={3}
              maxLength={1000}
              aria-label="Write a comment"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-[10px] text-ink-3">Be specific. Price predictions need a timeframe.</span>
              <Button size="sm" className="h-7 text-[11px]" onClick={() => void postComment()} disabled={submitting || !body.trim()}>
                {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Post comment
              </Button>
            </div>
            {commentError ? <p className="mt-1 text-[11px] text-down">{commentError}</p> : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3 text-[12px] text-ink-3">
            Sign in to join the discussion.
            <Button asChild size="sm" variant="outline" className="h-7 text-[11px]">
              <Link href={`/login?next=${encodeURIComponent(`/social/${id}`)}`}>Sign in</Link>
            </Button>
          </div>
        )}

        {commentsQuery.isLoading ? (
          <div className="space-y-2 p-3">
            {Array.from({ length: 3 }).map((_, index) => <div key={index} className="h-12 animate-pulse rounded bg-elevated" />)}
          </div>
        ) : commentsQuery.error ? (
          <p className="p-3 text-[12px] text-down">{errorMessage(commentsQuery.error)}</p>
        ) : comments.length === 0 ? (
          <p className="p-4 text-[12px] text-ink-3">No comments yet. The first reply sets the tone.</p>
        ) : (
          <ul className="divide-y divide-line">
            {comments.map((comment) => (
              <li key={comment.id} className="flex gap-2.5 px-3 py-2.5">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-line bg-elevated text-[10px] font-semibold text-ink-2">
                  {comment.author?.displayName.slice(0, 1).toUpperCase() ?? "?"}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {comment.author ? (
                      <Link href={`/u/${comment.author.username}`} className="font-medium text-ink hover:text-brand-bright">
                        {comment.author.displayName}
                      </Link>
                    ) : (
                      <span className="text-ink-3">Deleted user</span>
                    )}
                    <span className="text-ink-3" suppressHydrationWarning>{timeAgo(comment.createdAt)}</span>
                  </div>
                  <p className={cn("mt-0.5 whitespace-pre-wrap text-[12px] leading-relaxed text-ink-2")}>{comment.body}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
