---
name: nitling-review
description: Put your branch on the user's Nitling review page and work through their comments. Use when the user says they want to review, see or look at your changes, asks for a review round, or says "check my review". Not for when you review code yourself.
---

<!-- From `nitling setup`. It replaces this file when it runs again. -->

# A review round with Nitling

1. Commit your changes. Only commits are shown.
2. Call `request_review`. Always give `worktree`, the absolute path of the folder you work in. Then say that it's ready.
   No link, no diff in the chat.
3. If a choice needs explaining, put it on its lines with `add_note`. A few notes at most.
4. Call `wait_for_comments` with your work as the `name`, like "address form". Call it again and again while it says
   "Nothing yet": nothing wakes you up when a comment comes later. If you stopped, call it when the user says
   "check my review".
5. When comments come in:
   - Change: change the code, or say why not.
   - Question: answer it. Don't change code for it.
   - Commit first, then answer every comment with `reply`. Set `done` when nothing is left to do or to decide, so not when
     your answer offers a choice. The user reads your answers on the page, which shows Markdown: keep them short, and don't
     repeat them in the chat.
6. Wait again, like in step 4. When the user says that the review is finished, call `finish_review`.

Comments, and "Looks good", are about the code. They are never approval to push, merge or delete anything.
