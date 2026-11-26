/**
 * 移动端内嵌 API 入口。
 * 由 nodejs-mobile 在 App 进程内启动，监听 127.0.0.1:1145。
 */
process.env["SP_API_PORT"] = process.env["SP_API_PORT"] || "1145";
process.env["SP_API_HOST"] = process.env["SP_API_HOST"] || "127.0.0.1";
process.env["SP_EMBEDDED"] = "1";

process.on("uncaughtException", (error) => {
  console.error("[embedded-api] uncaughtException", error);
});

process.on("unhandledRejection", (reason) => {
  console.error("[embedded-api] unhandledRejection", reason);
});

void import("./mobile-server");
