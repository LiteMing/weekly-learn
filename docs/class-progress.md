# Class-scoped learning reports

Class membership is stored explicitly through `students.class_id`. The application does not infer class membership from account-number prefixes. Teacher reports, review summaries, student profiles, and CSV exports use the selected class filter consistently.

Class identifiers and display names belong to each installation. Example fixtures use synthetic class IDs and synthetic student accounts. A deployment can import its own class relations through the protected teacher API.

The optional local roster feature stores a name-to-account mapping in the browser. The mapping is not sent to the server. Production snapshots and student learning records should remain outside the public source repository.

See `shared/classes.ts` for the class import schema and `server/teacher-dashboard.ts` for report scoping.
