# Card Game Effect Automation

## Convert effect text before runtime

- Convert each card effect ahead of time into structured data with its timing, its condition, its cost and an ordered list of commands. Treat the text before the cost separator as a cost that must be paid before the effect resolves.

- Let the game engine execute only the structured commands at runtime. Never have the engine or a model re-read and re-interpret the natural language effect text during play, because one wording fix then breaks other cards in hard to trace ways.

- Grow the shared command vocabulary by frequency across the whole card pool. Check whether an existing command already covers a new card before adding a per-card special case, and reuse the same command whether it appears as a cost or as an effect.

- Audit for duplicated handling before adding code. When many cards share one action in different positions, merge them into one parameterized command.

- Keep unconverted cards on a manual assist path instead of guessing. Mark each ability as automatic, partial or manual so coverage is countable at any time.

## Settle ambiguous effects with the user

- Group unprocessed abilities by their shared ambiguity pattern rather than asking card by card. Give each group a stable ID and work through one group at a time.

- Before presenting a proposal, read each card's original catalog text directly and check the ability number, its timing and every number in it against that text. Never build a proposal from a diagnosis summary, a grouping note or memory, because a summary often extracts one ability and drops the context that separates it from the card's other abilities. When a summary and the original text differ, follow the original and say so in the proposal.

- Present each group in chat as an interpretation proposal plus numbered questions, unless the user asks for a file. Name every card with both its card name and its product code so the user can find it without asking.

- Wait for the user's ruling on each numbered question before implementing that group. Do not settle a rules interpretation by inference when the user is the rules authority. When a ruling reply's numbering or quoted message does not line up with the questions asked, restate your reading card by card in the message that starts implementation, so a mismatch is visible before code is written.

- Ask explicitly about the edge cases that recur. Cover zero targets, whether all listed properties must hold, printed values versus modified values, whether a reference is read at trigger time or resolution time, whether granted information resets when a card leaves play, whether a cost can be paid when no target exists, and whether one card can satisfy a count of two.

- Record each confirmed ruling where later work will find it, with the group ID and the cards it covers. Apply a ruling to every card in its pattern, not only the card that prompted the question.

## Verify mechanically

- Verify the structured data against the original effect text with an automated check before enabling a conversion. A conversion that cannot be checked stays manual.

- Reproduce a reported bug as a failing test before fixing it. Fix the shared command or conversion rule rather than patching the single card when the pattern is shared.

- Regenerate test snapshots only through the project's snapshot update command, and only when the change is intended. Read the snapshot diff before accepting it.

- Report progress in counts the user can check. Give automatic, partial and manual totals before and after, the test count and result, the code size change, and anything left unverified or unrun.

- Explain the state in plain words first. Say what the engine now understands, what it still cannot, and what the next group needs from the user, without leading with internal file or module names.

## Change the app around the engine

- Before deleting features in a batch, list what each deletion makes impossible, including entry points such as a search filter or a manual refresh control that other features depend on. Confirm that list with the user when a deletion could remove the only way to reach something still wanted.

- Delete a feature completely when the user says to remove it, rather than hiding it. Do not revive a deleted feature, explanation or control unless the user asks for it again.

- Keep the play board at a fixed size across states and screen sizes. Check that every card fits its frame in both orientations, that labels do not overlap, and that controls stay reachable without scrolling, on phone and desktop widths.

- Keep the keyword search field list explicit and limited to fields a user searches by, such as card name, product code, effect text, group and unit. Leave packaging metadata such as the expansion or product name out of keyword matching, because a short name query can be a substring of a common packaging word and flood the results with unrelated cards. When fixing search, report the hit count for such a short query before and after, and state which fields the search covers.

- Prefer subtraction when proposing changes. Offer removals, merges of duplicated displays and measurable reductions in code, counts or waiting time before offering additions.

- Treat image and board heaviness as a measured problem. Report what dominates the size or load time before proposing a fix, and verify the improvement with the same measurement.

## Available connectors

- Use `muse.connector_search` to find other connectors and `muse.skill_search` to find related skills.

- If nothing here fits, look on the web for a maintained API or MCP server and set it up with [Custom Connectors and MCPs](/opt/muse/skills/custom-connector-setup/SKILL.md), or build a custom connector.

## Alternatives for better results

- Cross-check ambiguous wording against the game's official rules document and official Q and A before asking the user. Bring only the questions those sources do not settle.

- When a new card set arrives, run the same pipeline on the new cards only, leaving already verified conversions untouched.
