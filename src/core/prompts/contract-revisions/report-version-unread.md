# A report wake says when its version is still unread

Issue #2411: a Careful crewmate's report is answered within 5 seconds while the host still reads the version its branch holds, and the sort at the turn's end waits 60 seconds at most for that read.
Past that a wake that named the version an earlier report left would read as if the branch had not moved.

While the read still runs, the report wake now says that the app has not read the version the report is about yet, so any version named may be an earlier one (`VERSION_UNREAD_WORDS`).
It asks for no review at the earlier version, and the crew status names none.
Once the read ends, the host sorts that report once more when a review is then owed, unless its wake already asked for the review of that same version, and the new wake names the version in the words it always used.

Its home is the wake; no fixed context changes and no existing served sentence is altered.
