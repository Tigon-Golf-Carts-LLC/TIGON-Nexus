import { describe, it, expect } from "vitest";
import {
  resolveUserDeliveryChannels,
  type AlertType,
  type Severity,
} from "./alertService";
import type { NotificationPreference } from "@workspace/db";

// A fully-specified notification_preferences row. Individual tests override
// only the fields they care about.
function pref(overrides: Partial<NotificationPreference> = {}): NotificationPreference {
  return {
    id: 1,
    userId: 1,
    channelInApp: true,
    channelEmail: false,
    channelSlack: false,
    minSeverity: "medium",
    mutedTypes: null,
    starredSitesOnly: false,
    updatedAt: new Date(),
    ...overrides,
  };
}

const BACKUP: AlertType = "backup_integrity";
const CRITICAL: Severity = "critical";

describe("resolveUserDeliveryChannels — backup integrity admin escalation", () => {
  it("opts an un-configured admin into email + Slack on a backup failure", () => {
    const decision = resolveUserDeliveryChannels({
      alertType: BACKUP,
      alertSeverity: CRITICAL,
      alertWebsiteId: null,
      isAdmin: true,
      pref: undefined,
      isStarredSite: false,
    });
    expect(decision).toEqual({ inApp: true, email: true, slack: true });
  });

  it("does NOT escalate an un-configured non-admin (in-app only)", () => {
    const decision = resolveUserDeliveryChannels({
      alertType: BACKUP,
      alertSeverity: CRITICAL,
      alertWebsiteId: null,
      isAdmin: false,
      pref: undefined,
      isStarredSite: false,
    });
    expect(decision).toEqual({ inApp: true, email: false, slack: false });
  });

  it("respects an admin's explicit channel choices (email/Slack off stays off)", () => {
    const decision = resolveUserDeliveryChannels({
      alertType: BACKUP,
      alertSeverity: CRITICAL,
      alertWebsiteId: null,
      isAdmin: true,
      pref: pref({ channelEmail: false, channelSlack: false }),
      isStarredSite: false,
    });
    expect(decision).toEqual({ inApp: true, email: false, slack: false });
  });

  it("honors an admin who explicitly enabled email", () => {
    const decision = resolveUserDeliveryChannels({
      alertType: BACKUP,
      alertSeverity: CRITICAL,
      alertWebsiteId: null,
      isAdmin: true,
      pref: pref({ channelEmail: true }),
      isStarredSite: false,
    });
    expect(decision).toMatchObject({ email: true, slack: false });
  });

  it("does NOT escalate admins for non-backup alert types", () => {
    const decision = resolveUserDeliveryChannels({
      alertType: "anomaly_clicks",
      alertSeverity: CRITICAL,
      alertWebsiteId: 5,
      isAdmin: true,
      pref: undefined,
      isStarredSite: false,
    });
    expect(decision).toEqual({ inApp: true, email: false, slack: false });
  });

  it("suppresses delivery entirely when the admin muted backup_integrity", () => {
    const decision = resolveUserDeliveryChannels({
      alertType: BACKUP,
      alertSeverity: CRITICAL,
      alertWebsiteId: null,
      isAdmin: true,
      pref: pref({ mutedTypes: ["backup_integrity"] }),
      isStarredSite: false,
    });
    expect(decision).toBeNull();
  });
});

describe("resolveUserDeliveryChannels — existing filters still hold", () => {
  it("filters out alerts below the user's minimum severity", () => {
    const decision = resolveUserDeliveryChannels({
      alertType: "anomaly_clicks",
      alertSeverity: "medium",
      alertWebsiteId: 1,
      isAdmin: false,
      pref: pref({ minSeverity: "high" }),
      isStarredSite: false,
    });
    expect(decision).toBeNull();
  });

  it("filters out non-starred-site alerts when starredSitesOnly is set", () => {
    const decision = resolveUserDeliveryChannels({
      alertType: "anomaly_clicks",
      alertSeverity: CRITICAL,
      alertWebsiteId: 7,
      isAdmin: false,
      pref: pref({ starredSitesOnly: true }),
      isStarredSite: false,
    });
    expect(decision).toBeNull();
  });
});
