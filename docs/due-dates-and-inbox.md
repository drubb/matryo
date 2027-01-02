# Due dates and inbox

## My work

**My work** at the top of the sidebar collects entries from all boards you can see, including those shared with you:

- Everything with a due date, as **Overdue**, **Today**, **Next 7 days**, and **Later**. The time zone of your browser decides what is due today.
- Entries that are assigned to you but have no due date.

Click an entry to open it on its board. If any of the entries are on shared boards, you can limit those to the ones assigned to you. Your browser remembers the choice.

An entry leaves the page when it is [done](user-guide.md#done). Archived entries and everything inside archived boards are left out as well. What is inside a board that is done stays, until it is done itself.

### In your calendar

Calendar apps can show everything with a due date next to your other appointments.

1. Open **Settings → API tokens**, enter a name, choose **Calendar feed**, and create the token.
2. Copy the address. If you only want to see entries on shared boards that are assigned to you, tick the box below it first.
3. Subscribe to the address in your calendar app, for example with "From URL" in Google Calendar or "Add Subscription Calendar" on an iPhone.

Each entry is an event that lasts all day and links to its board. Entries that are [done](user-guide.md#done) stay in the calendar and have a ✓ behind their title. The app decides how often it looks for changes, which can take a day in Google Calendar. Services such as Google Calendar read the feed from their own servers, so your instance has to be reachable from the internet for them. Changes in the calendar do not reach Matryo.

Everyone who knows the address can read these entries, so [treat it like a password](security.md#calendar-feeds). To make it useless, revoke the token.

## Inbox

The bell at the top of every page opens your inbox and shows how many new items it has. An item appears when [something is due](#reminders), or when somebody else

- assigns you to an entry,
- comments on an entry that you created, are assigned to, or have commented on,
- shares a board with you or changes your access to it.

Click an item to open what it is about. That also marks it as read. Several comments on the same entry are one item until you have read it, and an assignment that ends before you have read about it disappears again.

In the settings, you can choose which of these events appear in your inbox. Items are deleted after 90 days, and right away if you can no longer see the entry. Entries from before version 2.9.0 do not always tell who created them. In that case, the owner of the board gets the item.

## Reminders

Matryo reminds you of due dates with an item in your inbox, for entries that are assigned to you and for unassigned entries on your own boards. This happens once a day at 9 AM. In the settings, you can choose another hour and get the reminder up to two weeks before the date, or turn reminders off.

- Each date causes one reminder. If you change the date, you get a new one. There is none for a date that you set for the same day after the reminders were sent, and none for dates in the past.
- Entries that are done, archived entries, and everything inside archived boards cause no reminders. An unread reminder disappears when the entry gets done, and comes back if you open the entry again.
- Reminders need your time zone. Matryo takes it from your browser when you open it for the first time, and you can change it in the settings, for example after moving.
- If the server was off, it makes up for missed reminders when it starts again.

## Push messages

Phones and computers can show new items of the inbox as a message, also while Matryo is closed. This is off until you turn it on for a device: open Matryo there, go to **Settings → Notifications**, choose **Turn on**, and allow messages when the browser asks. The first message confirms that it works.

- **Android and computers:** This works in the browser and in the [installed app](apps-and-import.md#installing-the-app).
- **iPhone and iPad:** Install the app first (iOS 16.4 or later), and turn messages on there. They do not work in Safari itself.
- Click a message to open the entry. This also marks the item as read. If more than three items arrive at once, you get one message for all of them.
- The settings list all devices that get messages. You can remove one that you no longer use from any other device.
- Messages end when you sign out. Every sign-in ends after 30 days, and so do the messages. They continue when you sign in again in the same browser.

Push messages need an address with HTTPS. They go through the service of the browser's vendor, which [cannot read them](security.md#push-messages).
