# Tasks before the board is read

The app is in reach before the task board's first read is answered, since the board is asked last (`docs/ios.md`, "Reading and returning").
Until then Tasks says nothing in place of an empty list, as the iPhone's does, and a search still says that nothing matches.
Once the board is read and holds no tasks, Tasks says so.

`TasksBoardHeldTest` holds the board's answer, opens Tasks in reach and reads no line, then sends an empty board and reads it.
