import type { JobHandler } from "@sge/jobs";
import { geoAlertsHandler } from "./alerts";
import { GEO_ALERTS_JOB, GEO_SCAN_JOB, GEO_SCHEDULE_JOB, geoScanHandler, geoScheduleHandler } from "./scans";

/** Every GEO background job, for the web tick and the worker. */
export function geoJobHandlers(): Record<string, JobHandler> {
  return { [GEO_SCAN_JOB]: geoScanHandler(), [GEO_SCHEDULE_JOB]: geoScheduleHandler(), [GEO_ALERTS_JOB]: geoAlertsHandler() };
}
