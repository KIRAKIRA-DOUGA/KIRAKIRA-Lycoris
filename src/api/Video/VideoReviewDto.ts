export type ReviewStatus = "pending" | "approved" | "rejected";
export type AssetProcessingState = "ready" | "waiting" | "failed";
export type AssetSlot = "current" | "pending";
export type ReviewStance = "approve" | "reject" | "lock" | "neutral";
export type ReviewTarget = "video" | "metadata" | `part:${string}` | `partSource:${string}` | `partTitle:${string}`;

export interface VideoReviewReason {
	reasonCodes?: string[];
	reasonDetail?: string;
	reasonSnapshot?: Record<string, string | Record<string, string>>;
}

interface RejectionFields {
	rejectReasonCodes?: string[];
	rejectReasonDetail?: string;
	rejectReasonSnapshot?: VideoReviewReason["reasonSnapshot"];
}

export interface VideoReviewTag {
	tagId: number;
	tagNameList: {
		lang: string;
		tagName: { name: string; isDefault: boolean; isOriginalTagName?: boolean }[];
	}[];
}

export interface VideoReviewMetadata {
	title?: string;
	image?: string;
	coverAssetId?: string | null;
	description?: string;
	videoTagList?: (VideoReviewTag | string)[];
	videoCategory?: string;
	copyright?: string;
	originalAuthor?: string;
	originalLink?: string;
	pushToFeed?: boolean;
	ensureOriginal?: boolean;
}

export interface VideoReviewMetadataDiff {
	field: keyof VideoReviewMetadata | "videoPartTitle";
	current?: VideoReviewMetadata[keyof VideoReviewMetadata];
	proposed?: VideoReviewMetadata[keyof VideoReviewMetadata];
	partId?: string;
}

export interface VideoReviewRevision extends VideoReviewMetadata {
	status: "pending" | "rejected";
	submittedAt?: number;
	reason?: VideoReviewReason;
}

export interface VideoReviewPart extends RejectionFields {
	partId: string;
	id?: string | number;
	videoPartTitle?: string;
	pendingTitle?: string;
	reviewStatus: ReviewStatus;
	processingState?: AssetProcessingState;
	pendingProcessingState?: AssetProcessingState;
	pendingAssetStatus?: "pending" | "rejected";
	pendingAssetReason?: VideoReviewReason;
	tiers?: unknown;
	pendingTiers?: unknown;
}

export interface VideoReviewVideo extends VideoReviewMetadata, RejectionFields {
	videoId: number;
	uploaderId?: number;
	uploader?: { uid?: number; username?: string; userNickname?: string };
	reviewStatus: ReviewStatus;
	reviewVersion: number;
	isLocked?: boolean;
	lockReason?: string;
	isHighlighted?: boolean;
	highlightSessionId?: string;
	highlightNote?: string;
	highlightedAt?: number;
	highlightedByUid?: number;
	highlightCommentCount?: number;
	stanceCounts?: Partial<Record<ReviewStance, number>>;
	videoPart: VideoReviewPart[];
	pendingRevision?: VideoReviewRevision;
	metadataDiff?: VideoReviewMetadataDiff[];
	pendingPartCount?: number;
	rejectedPartCount?: number;
	permissions?: VideoReviewPermissions;
	hasPendingRevision?: boolean;
	hasRejectedRevision?: boolean;
	assetState?: AssetProcessingState;
	uploadDate?: number;
	submittedAt?: number;
	publishedAt?: number;
	editDateTime?: number;
}

export interface VideoReviewClaim {
	claimId: string;
	videoId: number;
	claimedAt: number;
	expiresAt: number;
	maxExpiresAt: number;
}

export interface VideoReviewPool {
	available: number;
	highlighted: number;
	waiting: number;
	failed: number;
	claim?: VideoReviewClaim;
	serverTime: number;
}

export interface VideoReviewClaimResult {
	claim: VideoReviewClaim;
	serverTime: number;
}

export interface VideoReviewTargets {
	targetPartIds: string[];
	metadata: boolean;
	partSourceIds: string[];
	partTitleIds?: string[];
}

export interface VideoReviewDecision extends VideoReviewReason {
	target: ReviewTarget;
	result: "approve" | "reject";
}

interface VideoReviewLoggedDecision {
	target: ReviewTarget;
	result: "approve" | "reject";
	reason?: VideoReviewReason;
}

export interface VideoReviewLog extends VideoReviewReason {
	_id?: string;
	action: string;
	operatorUid?: number;
	operatorUUID?: string;
	reviewVersion?: number;
	createdAt: number | string;
	requestId?: string;
	reason?: VideoReviewReason;
	decisions?: VideoReviewLoggedDecision[];
}

export interface VideoReviewComment {
	_id?: string;
	highlightSessionId: string;
	authorUid?: number;
	authorUUID?: string;
	stance?: ReviewStance;
	content: string;
	createdAt: number | string;
}

export interface VideoReviewTemplate {
	code: string;
	texts: Record<string, string>;
}

export interface VideoReviewPermissions {
	decide?: boolean;
	preview?: boolean;
	lock?: boolean;
	unlock?: boolean;
	delete?: boolean;
	highlight?: boolean;
	unhighlight?: boolean;
	comment?: boolean;
	forceHighlight?: boolean;
	ownVideo?: boolean;
}

export interface VideoReviewDetail {
	video: VideoReviewVideo;
	claim?: VideoReviewClaim;
	targets: VideoReviewTargets;
	logs: VideoReviewLog[];
	comments: VideoReviewComment[];
	totalLogs?: number;
	totalComments?: number;
	reasonTemplates: VideoReviewTemplate[];
	permissions: VideoReviewPermissions;
	isOwnVideo?: boolean;
	currentClaimHeldByOther?: boolean;
	serverTime: number;
}

export interface VideoReviewAssetLink {
	link: string;
	expiresAt?: number;
	format: "dash" | "mp4";
}

export interface VideoReviewPage {
	videos: VideoReviewVideo[];
	total: number;
	page: number;
	pageSize: number;
	permissions?: VideoReviewPermissions;
}

export interface VideoReviewListFilter {
	page: number;
	pageSize: number;
	kvid?: number;
	uploaderId?: number;
	keyword?: string;
	status?: string;
	videoCategory?: string;
}

export interface VideoReviewContext {
	videoId: number;
	reviewVersion: number;
	claimId?: string;
	highlightSessionId?: string;
}

export type VideoReviewWrites = {
	"review/pool/claim": Record<string, never>;
	"review/pool/renew": { claimId: string };
	"review/pool/release": { claimId: string };
	"review/decide": VideoReviewContext & { decisions: VideoReviewDecision[] };
	"admin/lock": VideoReviewContext & { reason: string };
	"admin/unlock": VideoReviewContext;
	"admin/delete": VideoReviewContext;
	"review/highlight": VideoReviewContext & { note: string };
	"review/unhighlight": VideoReviewContext;
	"review/highlight/comment": VideoReviewContext & { content: string; stance: ReviewStance };
};

export type VideoReviewWrite = keyof VideoReviewWrites;

export type VideoReviewWriteResult<Action extends VideoReviewWrite> =
	Action extends "review/pool/claim" | "review/pool/renew" ? VideoReviewClaimResult :
	Action extends "review/decide" ? Pick<VideoReviewContext, "videoId" | "reviewVersion"> : object;
