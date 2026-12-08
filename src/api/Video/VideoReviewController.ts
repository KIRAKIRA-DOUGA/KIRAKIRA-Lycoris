import { fetchWithTimeout } from "api/tools/fetch";
import { backendUri } from "api/tools/getCorrectUri";
import { getUrlQuery } from "api/tools/url";
import type {
	AssetSlot, VideoReviewAssetLink, VideoReviewClaimResult, VideoReviewDetail, VideoReviewListFilter, VideoReviewPage,
	VideoReviewPool, VideoReviewWrite, VideoReviewWrites,
} from "./VideoReviewDto";

const credentials: RequestInit = { credentials: "include" };
const errors: Record<string, string> = {
	POOL_EMPTY: "目前没有可领取的任务。",
	FORBIDDEN: "没有执行此操作的权限。",
	UNAUTHORIZED: "请先登录管理控制台。",
	UNAUTHENTICATED: "请先登录管理控制台。",
	OWN_VIDEO: "根据回避规则，不能审核本人上传的稿件。",
	SELF_REVIEW: "根据回避规则，不能审核本人上传的稿件。",
	VERSION_CONFLICT: "稿件版本已变化。请重新加载并查看、播放当前版本。",
	CLAIM_EXPIRED: "租约已过期。请返回审核工作台领取任务。",
	CLAIM_LIMIT: "本次领取已到续租上限。",
	RENEW_LIMIT: "本次领取已到续租上限。",
	CLAIM_HELD: "稿件当前由其他审核员持有。",
	HIGHLIGHT_CLOSED: "讨论轮次已结束。请刷新查看当前状态。",
	ASSET_NOT_READY: "本次审核涉及的素材尚未就绪。",
	ASSET_RECLAIMED: "素材保留期已结束。请刷新稿件查看当前素材。",
	TRANSCODE_FAILED: "本次审核涉及的素材转码失败。",
	VIDEO_LOCKED: "稿件已锁定。请刷新查看当前状态。",
	VIDEO_DELETED: "稿件已删除。",
	PART_MISSING: "该分 P 已移除。请重新加载稿件。",
	IDEMPOTENCY_CONFLICT: "此请求编号已用于不同的请求。",
};

export class VideoReviewError extends Error {
	constructor(public readonly code: string, message?: string, public readonly status?: number) {
		super(errors[code] ?? message ?? "视频审核服务暂时不可用。");
	}
}

export function reviewErrorMessage(error: unknown) {
	return error instanceof VideoReviewError ? error.message : "暂时无法连接视频审核服务，请重试。";
}

export function reviewContextChanged(error: unknown) {
	return error instanceof VideoReviewError && [
		"VERSION_CONFLICT", "CLAIM_EXPIRED", "CLAIM_HELD", "HIGHLIGHT_CLOSED", "VIDEO_LOCKED", "VIDEO_DELETED", "PART_MISSING", "TARGETS_MISMATCH",
		"ASSET_RECLAIMED",
	].includes(error.code);
}

type ReviewEnvelope<T> = T & { success?: boolean; code?: string; errorCode?: string; message?: string };

async function requestReview<T>(path: string, options: RequestInit): Promise<T> {
	if (!backendUri) throw new VideoReviewError("NO_BACKEND", "当前控制台未连接后端服务。");
	const response = await fetchWithTimeout(`${backendUri}video/${path}`, {
		...credentials,
		...options,
	}, 30000, true);
	const payload = await response.json().catch(() => undefined) as ReviewEnvelope<T> | undefined;
	if (response.ok && payload?.success) return payload;
	const code = payload?.errorCode ?? payload?.code ?? (response.status === 403 ? "FORBIDDEN" : response.status === 401 ? "UNAUTHORIZED" : "UNKNOWN");
	throw new VideoReviewError(code, payload?.message, response.status);
}

function getReview<T>(path: string, query: Record<string, unknown> = {}) {
	return requestReview<T>(`${path}${getUrlQuery(query)}`, { method: "GET" });
}

function postReview<T>(path: string, body: object) {
	return requestReview<T>(path, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

export const listReviewVideos = (filter: VideoReviewListFilter) =>
	getReview<VideoReviewPage>("admin/list", { ...filter });

export const getVideoReviewDetail = (videoId: number, historyPage = 1, commentPage = 1, highlightSessionId?: string) =>
	getReview<VideoReviewDetail>("admin/detail", { videoId, historyPage, commentPage, highlightSessionId });

export const listHighlightedVideos = (page: number, pageSize: number) =>
	getReview<VideoReviewPage>("review/highlight/list", { page, pageSize });

export const getReviewPool = () => getReview<VideoReviewPool>("review/pool/status");

export const refreshReviewAsset = (videoId: number, partId: string, slot: AssetSlot, reviewVersion: number) =>
	postReview<VideoReviewAssetLink>("admin/refreshAssetLink", { videoId, partId, slot, reviewVersion });

export function createVideoReviewWriter() {
	const pending = new Map<string, string>();

	return async <Action extends VideoReviewWrite>(
		action: Action,
		body: VideoReviewWrites[Action],
	): Promise<Action extends "review/pool/claim" | "review/pool/renew" ? VideoReviewClaimResult : object> => {
		type Result = Action extends "review/pool/claim" | "review/pool/renew" ? VideoReviewClaimResult : object;
		const key = `${action}:${JSON.stringify(body)}`;
		const requestId = pending.get(key) ?? crypto.randomUUID();
		pending.set(key, requestId);
		try {
			const result = await postReview<Result>(action, { ...body, requestId });
			pending.delete(key);
			return result;
		} catch (error) {
			if (error instanceof VideoReviewError && error.status !== undefined && error.status < 500) pending.delete(key);
			throw error;
		}
	};
}
