import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import test from "node:test";
import {
  db,
  feedbackActionsTable,
  feedbackRecordsTable,
} from "@workspace/db";
import { eq } from "drizzle-orm";
import feedbackRouter from "./feedback";

const app = express();
app.use(express.json());
app.use(feedbackRouter);

function request(
  server: http.Server,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const requestBody = body === undefined ? undefined : JSON.stringify(body);
    const address = server.address();
    if (!address || typeof address === "string") {
      reject(new Error("Test server is not listening on a TCP port"));
      return;
    }
    const req = http.request(
      {
        host: "127.0.0.1",
        port: address.port,
        method,
        path,
        headers: requestBody
          ? {
              "content-type": "application/json",
              "content-length": Buffer.byteLength(requestBody),
            }
          : undefined,
      },
      (res) => {
        let responseBody = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          responseBody += chunk;
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: responseBody ? JSON.parse(responseBody) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    if (requestBody) req.write(requestBody);
    req.end();
  });
}

function listen(): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.once("error", reject);
    server.listen(0, () => resolve(server));
  });
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

test("feedback actions retain completion state, support filters, and cascade on record deletion", async () => {
  const server = await listen();
  let recordId: number | undefined;

  try {
    const createRecord = await request(server, "POST", "/feedback", {
      type: "complaint",
      feedbackDate: "2026-08-25",
      title: `Completion persistence regression ${Date.now()}`,
      sourceName: "Test resident",
      sourceRelationship: "Resident",
      category: "Communication",
      details: "A test feedback record",
      priority: "High",
      status: "Open",
    });
    assert.equal(createRecord.status, 201);
    const record = createRecord.body as { id: number; actions: unknown[] };
    recordId = record.id;
    assert.deepEqual(record.actions, []);

    const createAction = await request(
      server,
      "POST",
      `/feedback/${record.id}/actions`,
      {
        title: "Call the resident back",
        owner: "Manager",
        dueDate: "2026-08-27",
        status: "Not Started",
      },
    );
    assert.equal(createAction.status, 201);
    const action = createAction.body as {
      id: number;
      feedbackId: number;
      status: string;
      completedAt: string | null;
    };
    assert.equal(action.feedbackId, record.id);
    assert.equal(action.status, "Not Started");
    assert.equal(action.completedAt, null);

    const filteredList = await request(
      server,
      "GET",
      "/feedback?type=complaint&status=Open&priority=High",
    );
    assert.equal(filteredList.status, 200);
    const filteredRecords = filteredList.body as Array<{
      id: number;
      actions: Array<{ id: number; status: string }>;
    }>;
    assert.equal(filteredRecords.some((item) => item.id === record.id), true);
    assert.deepEqual(
      filteredRecords.find((item) => item.id === record.id)?.actions,
      [{ ...action, status: "Not Started", completedAt: null }],
    );

    const completeAction = await request(
      server,
      "PATCH",
      `/feedback/${record.id}/actions/${action.id}`,
      {
        status: "Completed",
        completionNotes: "Discussed the concern and agreed next steps.",
      },
    );
    assert.equal(completeAction.status, 200);
    const completed = completeAction.body as {
      status: string;
      completionNotes: string;
      completedAt: string | null;
    };
    assert.equal(completed.status, "Completed");
    assert.equal(
      completed.completionNotes,
      "Discussed the concern and agreed next steps.",
    );
    assert.ok(completed.completedAt);
    assert.doesNotThrow(() => new Date(completed.completedAt as string));

    const fetchedRecord = await request(
      server,
      "GET",
      `/feedback/${record.id}`,
    );
    assert.equal(fetchedRecord.status, 200);
    const persisted = fetchedRecord.body as {
      actions: Array<{
        id: number;
        status: string;
        completedAt: string | null;
      }>;
    };
    assert.equal(persisted.actions.length, 1);
    assert.equal(persisted.actions[0]?.id, action.id);
    assert.equal(persisted.actions[0]?.status, "Completed");
    assert.equal(persisted.actions[0]?.completedAt, completed.completedAt);

    const deleteRecord = await request(server, "DELETE", `/feedback/${record.id}`);
    assert.equal(deleteRecord.status, 204);
    const remainingActions = await db
      .select()
      .from(feedbackActionsTable)
      .where(eq(feedbackActionsTable.feedbackId, record.id));
    assert.deepEqual(remainingActions, []);
    const remainingRecords = await db
      .select()
      .from(feedbackRecordsTable)
      .where(eq(feedbackRecordsTable.id, record.id));
    assert.deepEqual(remainingRecords, []);
    recordId = undefined;
  } finally {
    if (recordId !== undefined) {
      await db
        .delete(feedbackActionsTable)
        .where(eq(feedbackActionsTable.feedbackId, recordId));
      await db
        .delete(feedbackRecordsTable)
        .where(eq(feedbackRecordsTable.id, recordId));
    }
    await close(server);
  }
});