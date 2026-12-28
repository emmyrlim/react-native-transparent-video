// The scheduler of React 17 opens a MessageChannel that it never closes, which prevents the tests
// from exiting since Node.js 15. It uses timers when there is none.
delete global.MessageChannel;
