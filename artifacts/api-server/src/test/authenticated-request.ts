import http from "node:http";
import express, { type Request } from "express";
import router from "../routes/index";

export type TestRole = "none" | "staff" | "admin";

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.log = {
    info: () => undefined,
    error: () => undefined,
    warn: () => undefined,
  } as unknown as Request["log"];
  const role = (req.header("x-test-role") ?? "none") as TestRole;
  const userId = req.header("x-test-user-id");
  req.user =
    role === "none"
      ? undefined
      : ({
          id: userId ?? (role === "admin" ? "test-admin" : "test-staff"),
          name: role === "admin" ? "Test Manager" : "Test Staff",
          email: `${role}@example.test`,
          firstName: "Test",
          lastName: role === "admin" ? "Manager" : "Staff",
          profileImageUrl: null,
          role,
          isVisitMentor: false,
        } as Express.User);
  req.isAuthenticated = function (this: Request) {
    return this.user != null;
  } as Request["isAuthenticated"];
  next();
});
app.use(router);

export function request(
  server: http.Server,
  method: string,
  path: string,
  role: TestRole,
  body?: unknown,
  userId?: string,
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const requestBody = body === undefined ? undefined : JSON.stringify(body);
    const address = server.address();
    if (!address || typeof address === "string") {
      reject(new Error("Test server is not listening"));
      return;
    }
    const req = http.request(
      {
        host: "127.0.0.1",
        port: address.port,
        method,
        path,
        headers: {
          "x-test-role": role,
          ...(userId ? { "x-test-user-id": userId } : {}),
          ...(requestBody
            ? {
                "content-type": "application/json",
                "content-length": Buffer.byteLength(requestBody),
              }
            : {}),
        },
      },
      (res) => {
        let responseBody = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (responseBody += chunk));
        res.on("error", reject);
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          const contentType = res.headers["content-type"] ?? "";
          const mediaType = contentType.split(";")[0].trim().toLowerCase();
          const isJson =
            mediaType === "application/json" ||
            /^application\/[^/\s]+\+json$/.test(mediaType);
          try {
            resolve({
              status,
              body: responseBody
                ? isJson
                  ? JSON.parse(responseBody)
                  : responseBody
                : undefined,
            });
          } catch (cause) {
            reject(
              new Error(
                `${method} ${path} returned HTTP ${status} with invalid JSON (${contentType}): ${responseBody}`,
                { cause },
              ),
            );
          }
        });
      },
    );
    req.on("error", reject);
    if (requestBody) req.write(requestBody);
    req.end();
  });
}

export function listen(): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.once("error", reject);
    server.listen(0, () => resolve(server));
  });
}

export function close(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}