/**
 * Runs the API under test with the built-in media worker as the video
 * dispatch strategy (`VIDEO_DISPATCH_STRATEGY=worker`). Import it before
 * `flow-app.ts`: the API reads its configuration once, when it is first
 * imported, and each flow test file runs in a process of its own, so no
 * other file is affected.
 */
process.env.VIDEO_DISPATCH_STRATEGY = "worker";
