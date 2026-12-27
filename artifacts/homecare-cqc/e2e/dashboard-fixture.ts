import { randomUUID } from "node:crypto";
import { test as base, expect } from "@playwright/test";
import { hashPassword } from "../../api-server/src/lib/auth";
import { pool } from "../../../lib/db/src";

type DashboardRole = "staff" | "admin";
type ClientFixture = { id: number; name: string; reference: string; careNeeds: string };
type DashboardFixture = {
  userId: string;
  assigned: ClientFixture;
  unassigned: ClientFixture;
  assignClient: () => Promise<void>;
  revokeClient: () => Promise<void>;
};

export const managerEndpoints = [
  "/api/dashboard/summary",
  "/api/kloes/readiness-reports",
];

export const test = base.extend<{
  dashboardRole: DashboardRole;
  dashboard: DashboardFixture;
  dashboardRequests: string[];
}>({
  dashboardRole: ["staff", { option: true }],
  // Never inherit the existing suite's manager session for a role-aware test.
  storageState: { cookies: [], origins: [] },
  dashboard: async ({ context, baseURL, dashboardRole }, use) => {
    if (!baseURL || new URL(baseURL).protocol !== "https:") {
      throw new Error("Dashboard tests require an HTTPS E2E_BASE_URL (secure session cookies).");
    }
    const suffix = randomUUID();
    const staffCode = `DASH-${suffix}`;
    const pin = "2468";
    const connection = await pool.connect();
    let userId: string | undefined;
    let clients: ClientFixture[] = [];
    try {
      await connection.query("BEGIN");
      const user = await connection.query<{ id: string }>(
        `INSERT INTO users (email, staff_code, first_name, last_name, password_hash, role, force_password_change)
         VALUES ($1, $2, 'Dashboard', 'Fixture', $3, $4, 'false') RETURNING id`,
        [`dashboard-${suffix}@example.test`, staffCode, await hashPassword(pin), dashboardRole],
      );
      userId = user.rows[0].id;
      const result = await connection.query<ClientFixture>(
        `INSERT INTO care_clients (name, reference, care_needs) VALUES ($1, $2, $3), ($4, $5, $6)
         RETURNING id, name, reference, care_needs AS "careNeeds"`,
        [`Assigned ${suffix}`, `DASH-A-${suffix}`, `Confidential assigned needs ${suffix}`,
          `Unassigned ${suffix}`, `DASH-U-${suffix}`, `Confidential unassigned needs ${suffix}`],
      );
      clients = result.rows;
      await connection.query("COMMIT");
    } catch (error) {
      await connection.query("ROLLBACK");
      throw error;
    } finally {
      connection.release();
    }

    try {
      const login = await context.request.post("/api/auth/login", {
        data: { staffCode, password: pin },
      });
      expect(login.ok(), "isolated fixture login succeeds").toBeTruthy();
      const assigned = clients[0];
      await use({
        userId: userId!,
        assigned,
        unassigned: clients[1],
        assignClient: async () => {
          await pool.query(
            "INSERT INTO care_client_assignments (client_id, staff_id) VALUES ($1, $2)",
            [assigned.id, userId],
          );
        },
        revokeClient: async () => {
          const result = await pool.query(
            "DELETE FROM care_client_assignments WHERE client_id = $1 AND staff_id = $2",
            [assigned.id, userId],
          );
          expect(result.rowCount, "only the fixture's existing assignment is revoked").toBe(1);
        },
      });
    } finally {
      // Exact IDs only; client deletion cascades to this fixture's assignments.
      await pool.query("DELETE FROM care_clients WHERE id = ANY($1::int[])", [clients.map(c => c.id)]);
      await pool.query("DELETE FROM sessions WHERE sess->'user'->>'id' = $1", [userId]);
      await pool.query("DELETE FROM users WHERE id = $1", [userId]);
    }
  },
  dashboardRequests: [async ({ page, dashboard, dashboardRole }, use) => {
    void dashboard; // Authenticate before navigation and keep data alive until teardown.
    const requests: string[] = [];
    const errors: string[] = [];
    page.on("request", request => requests.push(new URL(request.url()).pathname));
    page.on("pageerror", error => errors.push(error.message));
    await use(requests);
    expect(errors, "dashboard must not crash").toEqual([]);
    if (dashboardRole === "staff") {
      expect(requests.filter(path => managerEndpoints.includes(path)),
        "staff must never request manager summary or readiness data").toEqual([]);
    }
  }, { auto: true }],
});

export { expect };