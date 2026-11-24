"use client";

import { cn, formatDate, formatStorageSize, formatTime, type Nullable } from "@/shared/lib";
import { OFFLINE_MESSAGES, useOfflineGate } from "@/shared/offline-ux";
import { Button, EmptyState, Modal, SettingsRow, SettingsRowSkeleton, toast } from "@/shared/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DatabaseBackup } from "lucide-react";
import { useState } from "react";
import { deleteBackup, fetchBackups, runBackup } from "../api/backups";
import { describeOpsFailure } from "../model/ops-error";
import { OpsResultModal, type OpsResult } from "./ops-result-modal";

export type BackupPanelProps = {
  className?: string;
  /**
   * Whether a run can be dispatched, which is what 백업 생성 needs and nothing else here does.
   *
   * INFO: REQUIREMENTS.md § 12.4. `pg_dump` is a binary this app does not carry, so a run
   * has to be asked for. The list and the deletion read R2 directly and stay either way —
   * a deployment without that service can still see its dumps and drop one.
   */
  isOpsAvailable: boolean;
};

const BACKUPS_QUERY_KEY = ["ops", "backups"];

// INFO: Under `MAX_BACKUP_DAYS` in `scripts/ops/backup.ts`, so the skeleton is never taller than the list it stands in for.
const SKELETON_KEYS = ["a", "b", "c"];

/**
 * REQUIREMENTS.md § 12.4. The stored dumps, newest first, with 백업 생성 above them and
 * a per-row deletion.
 *
 * INFO: The list and the deletion act on R2 directly and report what they did. 백업 생성
 * only ASKS — it starts the same workflow the 05:00 schedule runs — so its modal says so,
 * and the run's push reaches one account of the two, which need not be the one that pressed
 * the button.
 */
export function BackupPanel({ className, isOpsAvailable }: BackupPanelProps) {
  const queryClient = useQueryClient();
  const backups = useQuery({ queryKey: BACKUPS_QUERY_KEY, queryFn: fetchBackups });
  const [result, setResult] = useState<Nullable<OpsResult>>(null);
  const [pendingFilename, setPendingFilename] = useState<Nullable<string>>(null);
  // INFO: § 12.4. Every control on this panel is a round trip to the deployment; the confirmation below is reached only through the gated row, so it needs no gate of its own.
  const createGate = useOfflineGate(OFFLINE_MESSAGES.create);
  const deleteGate = useOfflineGate(OFFLINE_MESSAGES.remove);
  const reloadGate = useOfflineGate(OFFLINE_MESSAGES.reload);
  const [isRunning, setIsRunning] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  return (
    <section className={cn("flex flex-col", className)}>
      <h2 className="px-md pt-md pb-xs text-title-sm text-meta">백업</h2>
      {!!isOpsAvailable && (
        <div className="px-md pb-sm">
          <Button
            disabled={isRunning}
            haptic
            {...createGate.blockedProps}
            onClick={createGate.guard(() => void createBackup())}
          >
            {isRunning ? "요청하는 중…" : "백업 생성"}
          </Button>
        </div>
      )}
      {renderList()}
      <Modal
        isOpen={pendingFilename !== null}
        header={{
          title: "이 백업을 삭제할까요?",
          description: `${pendingFilename ?? ""} · 삭제하면 되돌릴 수 없어요`,
        }}
        onClose={() => setPendingFilename(null)}
      >
        {/* WARN: `flex-1` on both — `Button` is `w-full shrink-0`, so a bare pair in a row would push the second one off the modal. */}
        <div className="flex gap-xs">
          <Button className="flex-1" variant="secondary" onClick={() => setPendingFilename(null)}>
            취소
          </Button>
          <Button
            className="flex-1"
            variant="destructive"
            disabled={isDeleting}
            haptic
            onClick={() => void removeBackup()}
          >
            삭제
          </Button>
        </div>
      </Modal>
      <OpsResultModal result={result} onClose={() => setResult(null)} />
    </section>
  );

  function renderList() {
    if (backups.isPending) {
      return SKELETON_KEYS.map((key) => <SettingsRowSkeleton key={key} />);
    }

    if (backups.isError) {
      return (
        <EmptyState
          className="mx-md"
          Icon={DatabaseBackup}
          description="백업 목록을 불러오지 못했어요"
          action={
            <Button
              className="w-auto"
              variant="secondary"
              {...reloadGate.blockedProps}
              onClick={reloadGate.guard(() => void backups.refetch())}
            >
              다시 시도
            </Button>
          }
        />
      );
    }

    if (backups.data.length === 0) {
      return (
        <EmptyState className="mx-md" Icon={DatabaseBackup} description="아직 백업이 없어요" />
      );
    }

    return backups.data.map((backup) => (
      <SettingsRow
        key={backup.filename}
        label={`${formatDate(backup.lastModified)} ${formatTime(backup.lastModified)}`}
        description={formatStorageSize(backup.sizeBytes)}
        Icon={DatabaseBackup}
        trailing={
          <Button
            className="w-auto"
            buttonClassName="min-h-9 px-sm text-button-sm"
            variant="secondary"
            haptic
            {...deleteGate.blockedProps}
            onClick={deleteGate.guard(() => setPendingFilename(backup.filename))}
          >
            삭제
          </Button>
        }
      />
    ));
  }

  async function createBackup() {
    setIsRunning(true);

    try {
      await runBackup();

      // WARN: 요청, never 완료. The dispatch answers once the run is QUEUED — the dump streams for minutes afterwards, and its push notification is the only thing that knows how it went.
      setResult({
        title: "백업을 요청했어요",
        description: "다 되면 알림으로 알려드릴게요",
        lines: [],
      });
    } catch (error) {
      setResult({
        title: "백업을 요청하지 못했어요",
        description: describeOpsFailure(error),
        lines: [],
      });
    } finally {
      setIsRunning(false);
      // INFO: The new dump is not there yet, so this only re-reads what a previous run may have changed while the screen was open.
      await queryClient.invalidateQueries({ queryKey: BACKUPS_QUERY_KEY });
    }
  }

  async function removeBackup() {
    if (pendingFilename === null) {
      return;
    }

    setIsDeleting(true);

    try {
      await deleteBackup(pendingFilename);
      setPendingFilename(null);
    } catch {
      toast.error("삭제하지 못했어요");
    } finally {
      setIsDeleting(false);
      // WARN: On the failed path too — a 404 means retention already dropped the dump, and the row it was tapped on has to leave rather than stay for another retry.
      await queryClient.invalidateQueries({ queryKey: BACKUPS_QUERY_KEY });
    }
  }
}
