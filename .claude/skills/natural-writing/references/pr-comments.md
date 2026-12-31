# Comments and replies on a pull request

**First, the user's voice.** Look at your list of skills: if one from a company plugin ends in `-lessons`, load it now
and then open the file `references/team-conventions.md` in its folder: loading the skill does not show it. Do both
before writing any comment, also when another skill already did the review. The file holds real comments to copy,
approval and tickets, and wins over this file, except that nothing is published without being asked. With no such
skill, follow the repo's earlier reviews.

## Format

```text
suggestion (blocking): El filtro de fechas se pierde al cambiar de página. ¿Lo guardamos en la URL?
```

| Label | Use |
|---|---|
| `issue (blocking)` | Data loss, security or a bug real use will hit. Say the fix in the same comment |
| `suggestion (blocking)` | Anything else that must change before merging |
| `suggestion (non-blocking)`, `nitpick (non-blocking)` | An improvement; minor style |
| `question (non-blocking)` | A real doubt |
| `thought (non-blocking)` | For later |
| `praise`, `note` | Something good and specific; information. No decorator |

- What happens, in the user's terms, and then a short question or proposal. The line of code gives the context.
- Certain or not, it is said as to a colleague: «¿Añadimos…?», «¿Qué te parece si…?». One question per comment.
- Paths, line numbers, SHAs, test names and how you measured it stay in the chat, next to the comment.
- Only comments that change the merge, plus those the user asks for. In a follow-up round, new blockers only.
- A reply answers what was asked and says what was done, or why not.

## Leave them on GitHub, as a draft

When the user asks to comment on or answer a pull request, or to review someone else's. If they want only the text,
or only a verdict, stop after step 1.

1. Show each one in the chat: `path:line`, then the body in a fenced `text` block.
2. Look for a pending review of theirs: GitHub allows one per person and pull request.

   ```bash
   gh pr view <n> --json id,headRefOid,url
   gh api "repos/{owner}/{repo}/pulls/<n>/reviews" --jq '.[] | select(.state=="PENDING") | {id, node_id}'
   gh pr diff <n>
   ```

3. Write them:
   - **There is none:** `gh api -X POST "repos/{owner}/{repo}/pulls/<n>/reviews" --input review.json`, with
     `commit_id` (the `headRefOid`), `body` and `comments[]` (`path`, `line`, `side: "RIGHT"`, `body`). Never set
     `event`: without it, the review stays `PENDING`.
   - **There is one:** add to it with GraphQL
     `addPullRequestReviewThread(input:{pullRequestReviewId, path, line, side: RIGHT, body})`. Do not delete it or
     change what it holds, and say that it was there.
   - **Replies:** use the pending review or create one with
     `addPullRequestReview(input:{pullRequestId, commitOID})`. Take each thread id (`PRRT_…`) from
     `pullRequest.reviewThreads`, then
     `addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId, pullRequestReviewId, body})`. Never omit
     `pullRequestReviewId`: it keeps the reply in the draft.
   - **Code outside the diff:** in the review's `body`, after its `path:line`. If the review already has a body,
     show the text in the chat instead and say that it is not saved on GitHub.
4. Check that the state is `PENDING`. Give the link `<PR url>/files` and say that only the user sees them, marked
   *Pending* next to each line, and that the review's body shows in *Finish your review*.

To reword a pending comment, REST returns 404: take its `node_id` from `GET .../reviews/{id}/comments` and use
`updatePullRequestReviewComment(input:{pullRequestReviewCommentId, body})`.

If `gh` fails or there is no pull request, give the texts and quote the error.

## Answer a review

1. Read each thread whole, with the earlier rounds and what was already decided on that point.
2. Look for the same mistake in the rest of the pull request.
3. Weigh what the reviewer proposes, not a neighbouring idea. Choose the smallest change: remove before adding.
   Show new code to the user before the push.
4. Every thread gets a reply before it is resolved. Work left for later is drafted as a ticket now, and the reply
   cites its key.
5. Save a reviewer's preference once the user accepts it.
