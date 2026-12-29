# When Works

A scheduling app where an organizer shares a link and respondents mark which dates they're free, with no sign-up needed. Groups add recurring planning on top.

## Language

### People

**Organizer**:
The person who runs a group or poll.
_Avoid_: Host, owner, creator

**Host**:
The person who hosts a hangout, often at their home. Not necessarily the organizer.
_Avoid_: Organizer

**Home ZIP**:
A group member's approximate home location, optionally entered by the organizer and visible only to them.
_Avoid_: Address, home address

### Polls

**Poll**:
An event that collects date availability from respondents for one hangout.
_Avoid_: Survey, form

**Automatic poll**:
A poll created by the daily cron from a group's schedule rather than by an organizer.
_Avoid_: Recurring event, auto-event

**Availability counts**:
A per-date tally, shown to respondents as they answer, of how many confirmed respondents are free out of all who have confirmed.
_Avoid_: Show who's free, response visibility

**Plus-one (+1)**:
One extra guest a respondent brings along, counted in the weighted attendee count.
_Avoid_: Guest, companion

**First confirmation**:
The moment a respondent first confirms their dates on a poll. Response speed is measured to this point, and later edits never move it.
_Avoid_: First tap, submission

### Hangouts

**Hangout**:
The get-together a poll exists to schedule.
_Avoid_: Event, meetup

**Outcome**:
Whether a hangout happened, was cancelled, or is unknown. It stays unknown until the organizer says otherwise.
_Avoid_: Status

**Recap**:
The organizer's record of a hangout, filled in afterwards. Attendees are never asked to complete one.
_Avoid_: Survey, feedback
