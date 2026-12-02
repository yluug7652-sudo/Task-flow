# Clean-extraction browser synchronization regressions
Fresh install + six migrations +91 unit +84 PG integration + builds +smoke passed on both initial attempts.
Attempt1:26 passed, historical Kanban touch test navigated before /board/move PATCH completion.
Attempt2:touch fixed and passed;26 passed, historical project-settings test reloaded after checking
the locally edited textarea value, not after the real PATCH persisted its new description.
Both tests now await successful real mutation responses and completion before reload,
retaining post-reload server-persistence assertions. Settings also checks rendered header description.
No application behavior, assertions of persisted content, or security policy weakened.
Raw failure traces excluded from delivery.
