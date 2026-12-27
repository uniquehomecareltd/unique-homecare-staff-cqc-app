process.env.HOMECARE_SERVERLESS = "1";

const server = await import("../artifacts/api-server/dist/index.mjs");
await server.ensureStarted();

export default server.default;
