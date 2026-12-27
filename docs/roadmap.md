# Roadmap

Ideas for future versions, sorted by value. Nothing here is a promise, and the order can change. Features that are planned next link to their issue. Finished ones are removed, and the others keep their number.

- **Value** is an estimate of how much a feature helps in daily use.
- **Effort** is relative. S means a few files without a schema change. M means new endpoints and UI, perhaps with a small migration. L also affects areas such as access rules, trash, export, or cleanup.
- **Depends on** uses the numbers in the first column. "Needs" means that the other feature has to come first. "Better after" means that it does not have to, but that the other order causes extra work later.

| #   | Feature                                                                  | Value               | Effort | Depends on               | Note                                            |
| --- | ------------------------------------------------------------------------ | ------------------- | ------ | ------------------------ | ----------------------------------------------- |
| 6   | [Inbox for what concerns you](https://github.com/drubb/matryo/issues/17) | High                | M      | None                     | Assignments, comments, and shared boards        |
| 26  | [Reminders for due dates](https://github.com/drubb/matryo/issues/18)     | High                | S to M | Needs 6                  | Also stores the time zone of each user          |
| 27  | [Push messages](https://github.com/drubb/matryo/issues/19)               | High                | M      | Needs 6, better after 26 | Off by default, for each device                 |
| 11  | Extension in the Chrome Web Store, plus Firefox                          | Medium              | S to M | None                     | Installing needs developer mode so far          |
| 12  | Offline reading in the installed app                                     | Medium              | M      | None                     | No offline editing                              |
| 13  | OpenAPI for a supported subset                                           | Medium              | M      | None                     | Request schemas exist already                   |
| 18  | Recurring cards                                                          | Medium              | M      | Better after 26          | Can use the job runner of the scheduled backups |
| 19  | Two-factor sign-in                                                       | Medium              | M      | None                     | Design together with 21 if both are wanted      |
| 20  | Public read-only links                                                   | Medium              | L      | None                     | Must also cover access to attached files        |
| 21  | Single sign-on (OIDC)                                                    | Low to medium       | L      | None                     | Mostly for teams                                |
| 22  | Webhooks                                                                 | Low                 | M      | Better after 13          | Receivers usually fetch details through the API |
| 23  | Translations                                                             | Depends on audience | L      | None                     | Gets more expensive with every new feature      |
