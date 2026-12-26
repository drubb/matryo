# Roadmap

Ideas for future versions, sorted by value. Nothing here is a promise, and the order can change. Features that are planned next link to their issue.

- **Value** is an estimate of how much a feature helps in daily use.
- **Effort** is relative. S means a few files without a schema change. M means new endpoints and UI, perhaps with a small migration. L also affects areas such as access rules, trash, export, or cleanup.
- **Depends on** uses the numbers in the first column. "Needs" means that the other feature has to come first. "Better after" means that it does not have to, but that the other order causes extra work later.

| #   | Feature                                                                    | Value               | Effort | Depends on                                            | Note                                                       |
| --- | -------------------------------------------------------------------------- | ------------------- | ------ | ----------------------------------------------------- | ---------------------------------------------------------- |
| 1   | [Scheduled backups](https://github.com/drubb/matryo/issues/1)              | High                | S      | None                                                  | The script exists, only interval and retention are missing |
| 2   | [My work view across all boards](https://github.com/drubb/matryo/issues/2) | High                | M      | None                                                  | Overdue, upcoming, and assigned entries                    |
| 3   | [Named API tokens with scopes](https://github.com/drubb/matryo/issues/3)   | High                | M      | None                                                  | Do this early, 4 and 13 build on it                        |
| 4   | MCP server                                                                 | High                | M      | Needs 3                                               | Read-only tokens, no delete tools at first                 |
| 5   | Trello and bookmark import                                                 | High                | M      | None                                                  | Adds to existing boards instead of replacing them          |
| 6   | Notifications (inbox, then push or ntfy)                                   | High                | M + M  | Browser push needs 8, the inbox and ntfy need nothing | Mainly for instances with several users                    |
| 7   | Attachments                                                                | High                | L      | None                                                  | Together with a ZIP export                                 |
| 8   | [PWA: installable](https://github.com/drubb/matryo/issues/4)               | Medium              | S      | None                                                  | Do this early, 12 and browser push build on it             |
| 9   | Keyboard shortcuts                                                         | Medium              | S      | None                                                  | `Ctrl+K` for search, a key for a new card                  |
| 10  | Calendar feed (iCal)                                                       | Medium              | S      | Better after 2                                        | Uses the same query for due entries                        |
| 11  | Extension in the Chrome Web Store, plus Firefox                            | Medium              | S to M | None                                                  | Installing needs developer mode so far                     |
| 12  | PWA: share target and offline reading                                      | Medium              | M      | Needs 8                                               | Share target probably not on iOS, no offline editing       |
| 13  | OpenAPI for a supported subset                                             | Medium              | M      | Needs 3                                               | Can share request schemas with 4                           |
| 14  | Duplicate and content templates                                            | Medium              | M      | Better after 7                                        | Copies must include attached files                         |
| 15  | Better search                                                              | Medium              | M      | None                                                  | Comments, plus label, date, and type filters               |
| 16  | Bulk actions                                                               | Medium              | M      | None                                                  | Move, label, or archive several entries                    |
| 17  | Card history                                                               | Medium              | M      | None                                                  | Overwritten text is lost so far                            |
| 18  | Recurring cards                                                            | Medium              | M      | None                                                  | Can share scheduled jobs with 1                            |
| 19  | Two-factor sign-in                                                         | Medium              | M      | None                                                  | Design together with 21 if both are wanted                 |
| 20  | Public read-only links                                                     | Medium              | L      | Better after 7                                        | Must also cover access to attached files                   |
| 21  | Single sign-on (OIDC)                                                      | Low to medium       | L      | None                                                  | Mostly for teams                                           |
| 22  | Webhooks                                                                   | Low                 | M      | Better after 3 and 13                                 | Receivers usually fetch details through the API            |
| 23  | Translations                                                               | Depends on audience | L      | None                                                  | Gets more expensive with every new feature                 |
