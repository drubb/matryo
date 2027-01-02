# Roadmap

Ideas for future versions, sorted by value. Nothing here is a promise, and the order can change. Features that are planned next link to their issue. Finished ones are removed, and the others keep their number.

- **Value** is an estimate of how much a feature helps in daily use.
- **Effort** is relative. S means a few files without a schema change. M means new endpoints and UI, perhaps with a small migration. L also affects areas such as access rules, trash, export, or cleanup.
- **Depends on** uses the numbers in the first column. "Needs" means that the other feature has to come first. "Better after" means that it does not have to, but that the other order causes extra work later.

| #   | Feature                                         | Value               | Effort | Depends on      | Note                                                            |
| --- | ----------------------------------------------- | ------------------- | ------ | --------------- | --------------------------------------------------------------- |
| 34  | Calendar view of due dates                      | High                | M      | None            | By month, and dates change by drag-and-drop                     |
| 35  | Limits for the number of entries in a column    | Medium to high      | S to M | None            | A warning only, moving an entry there stays possible            |
| 11  | Extension in the Chrome Web Store, plus Firefox | Medium              | S to M | None            | Installing needs developer mode so far                          |
| 12  | Offline reading in the installed app            | Medium              | M      | None            | No offline editing                                              |
| 13  | OpenAPI for a supported subset                  | Medium              | M      | None            | Request schemas exist already                                   |
| 18  | Recurring cards                                 | Medium              | M      | None            | Can use the job runner of the scheduled backups                 |
| 19  | Two-factor sign-in                              | Medium              | M      | None            | Design together with 21 if both are wanted                      |
| 28  | Custom fields for all types of entries          | Medium              | L      | None            | Fields belong to the owner of a board, like labels              |
| 33  | Import of CSV files                             | Medium              | M      | None            | Covers many apps, but not comments, checklists, and files       |
| 36  | Columns that can be collapsed on a board        | Medium              | S      | None            | So far, only the sidebar can do this                            |
| 37  | Mentions of people in comments                  | Medium              | M      | None            | Creates an inbox item, useful on shared boards only             |
| 38  | Relations between entries                       | Medium              | M to L | None            | Such as "blocked by", must not reveal entries on private boards |
| 21  | Single sign-on (OIDC)                           | Low to medium       | L      | None            | Mostly for teams                                                |
| 29  | Personal voting links for visitors              | Low to medium       | M      | None            | One voter for each link, on any number of devices               |
| 30  | Print styles for boards and entries             | Low to medium       | S      | None            | So far, only the visible part is printed                        |
| 32  | Import from WeKan                               | Low to medium       | S to M | None            | JSON export similar to Trello, M with attached files            |
| 22  | Webhooks                                        | Low                 | M      | Better after 13 | Receivers usually fetch details through the API                 |
| 24  | More languages                                  | Depends on requests | M each | None            | One message file each, regions such as en-GB too                |
