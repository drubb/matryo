# Sharing and working together

## Sharing boards

Open a board and click **Share** to give other users access to it and everything inside it. Home itself cannot be shared.

| Access   | Allows                                                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can view | Open boards, cards, links, and the archive, mark favorites, and vote                                                                              |
| Can edit | Also create, change, move, duplicate, and delete everything inside the board, but not move, archive, duplicate, or delete the shared board itself |
| Owner    | Also share the board, take away access, and move items out of it. Boards belong to the user whose Home they are in, never to admins               |

- Shared boards appear under **Shared with me** in the sidebar and in the browser extension. You can leave them at any time.
- Access given on a nested board adds to the access from the boards around it. It can be raised there, but not reduced.
- Everyone with access can see who else has it. To share boards, all signed-in users can see the names of the active accounts.
- Deleted items go to the trash of the owner. Whoever deleted them can undo that right away, and restored boards are shared again as before.
- Labels belong to the owner. Editors can assign the ones that are already used on the boards they can see.
- Moving something to a board of another user makes that user the owner. Matryo asks before it does that.

## Working together

This is how people work together on a shared board:

- Changes by others appear on their own. While you drag something or have a dialog open, they wait until you are done.
- Everyone with access to a board can be assigned to the cards, links, and boards in it. An assignment ends when the person loses access.
- Editors and the owner can comment on cards and links, and viewers can read along. Authors can change and delete their comments, and the owner of the board can delete all of them.
- Everyone with access, including viewers, can [vote](#votes) for cards and links once voting is turned on. The votes of a person end when they lose access.
- **More → Activity** above the board lists who added, changed, moved, archived, deleted, or commented on something, for 90 days. It starts when a board is shared, and new members only see what happened since they joined.

The [inbox](due-dates-and-inbox.md#inbox) tells you what concerns you.

## Votes

Votes help to choose from a list, for example of ideas or tasks, alone or together with others. Voting is off at first. Everyone who can edit a board can turn it on with **More → Voting** above the board:

- **Limit the votes of each person** gives everyone the same number of votes for the whole board, up to 100. The number of votes you have left is shown above the board. Without a limit, everyone can give one vote to each entry.
- **Allow several votes for one entry** lets people use their votes as they like, for example two for one card and one for each of three others. This needs a limit.

Cards and links can get votes, boards and collections cannot. Click the thumb on a card or in its dialog to vote, and again to take the vote back. If several votes are allowed, use **−** and **+** instead. In the minimal card layout on a touch screen, vote in the dialog. Cards show the votes of all people together, and the dialog shows who they are from. [Visitors](#votes-from-visitors) with a public link can vote too, if you allow it. The board can be [sorted](user-guide.md#sorting) by votes and filtered for entries with or without them.

- Boards and collections inside a board have their own settings and their own votes.
- Votes on archived and deleted entries do not count, so you can use them again. If you restore such an entry, its votes come back as well.
- If you lower the limit or turn voting off, existing votes stay. People with too many votes have to take some back before they can vote again.
- **Remove all votes** starts a new round. It affects everyone, includes archived entries, and cannot be undone.

## Public links

A public link shows a board or collection to people without an account. Open it, click **Share**, and then **Create public link**. Only the owner can do this, and Home cannot have a public link.

- Everyone who has the link can view the board **and everything inside it**, including nested boards, images, and attached files. The link works in any browser and can be passed on.
- Visitors can only vote, and only if you [allow it](#votes-from-visitors). They do not see comments, people, the activity log, archived entries, or the boards around it.
- Changes on the board appear for visitors on their own, within a few seconds.
- Under **Last day** you can choose when the link ends. Without a day, it works until you revoke it.
- Your public boards are listed under **Public boards** in the sidebar, where you can copy or revoke their links. The **Share** dialog can do the same.
- A revoked link never works again. A new one gets a different address.
- Everyone with access to the board sees above it that it is public, also on the boards inside it.

A link keeps working if you move or archive the board. It ends when the board moves to another user, and it pauses while the board is in the trash. Copies, templates, and exports do not contain it. Read about [what to keep in mind](security.md#public-links) before you share a link.

### Votes from visitors

Turn on **Visitors can vote** in the **Share** dialog to let people vote without an account. It applies to the board and the boards inside it, but only where [voting](#votes) is turned on. Without it, visitors do not see any votes.

- The rules of the board apply to visitors as well, for example the limit for each person.
- Visitors see how many votes an entry has, but never who they are from. You see the names of members and the number of visitors.
- Matryo recognizes visitors by a cookie, which it only sets with the first vote. In another browser, the same person can vote again. Use this for ideas and feedback, not for binding decisions.
- People who are signed in and have access to the board vote with their account. If they voted in the same browser before they signed in, these votes move to the account, so members of the board then see their name. Votes for the same entry are not added up, and the limit of the board still applies.
- **Remove all votes** also removes those of visitors. If you revoke the link, they stay.
