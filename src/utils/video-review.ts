import type { ReviewStance, ReviewStatus, VideoReviewReason, VideoReviewTemplate } from "api/Video/VideoReviewDto";

export const videoReviewStatusLabels: Record<ReviewStatus, string> = {
	pending: "待审核",
	approved: "已通过",
	rejected: "已打回",
};

export const videoReviewStanceLabels: Record<ReviewStance, string> = {
	approve: "建议通过",
	reject: "建议打回",
	lock: "建议锁定",
	neutral: "仅讨论",
};

export function formatReviewDate(value?: number | string) {
	if (!value) return "—";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "—";
	return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function reviewReasonText(texts?: Record<string, string>) {
	if (!texts) return "";
	return texts["zh-CN"] ?? texts.zh_CN ?? texts.zh ?? texts.Chinese ?? texts["en-US"] ?? texts.en ?? Object.values(texts)[0] ?? "";
}

export function reviewReasonLabel(template: VideoReviewTemplate) {
	return reviewReasonText(template.texts) || template.code;
}

export function describeReviewReason(reason?: VideoReviewReason) {
	if (!reason) return "";
	const texts = reason.reasonCodes?.map(code => {
		const snapshot = reason.reasonSnapshot?.[code];
		return (typeof snapshot === "string" ? snapshot : reviewReasonText(snapshot)) || code;
	}) ?? [];
	if (reason.reasonDetail) texts.push(reason.reasonDetail);
	return texts.join("；");
}

export function reviewRoute(videoId: number, from: "pool" | "highlight" | "manage") {
	return { path: `/video/review/${videoId}`, query: { from } };
}
