# Media and asynchronous tasks

The current learning flows use text, choice questions, and bundled audio assets. Image uploads, learner recordings, video processing, and AI-based media evaluation are not enabled.

When media input is introduced, keep large files out of the application database and out of the request path that serves ordinary learning interactions. A suitable flow is:

1. The learner requests an upload authorization from the application API.
2. The browser uploads the file to private object storage using a short-lived authorization.
3. The API records the object reference and creates a durable processing job.
4. A background worker submits the job to an OCR, transcription, or multimodal provider.
5. The learner checks the job status and receives structured feedback when it is ready.

The server-side API should store opaque object references, status, result schema version, and timestamps. Restrict access by account, define retention and deletion behavior, limit file size and processing cost, and keep provider credentials on the server. Long-running work should use a persistent job table or a managed queue rather than holding a browser request open.
