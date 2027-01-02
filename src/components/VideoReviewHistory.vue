<script setup lang="ts">
	import { computed, ref, shallowRef } from "vue";
	import { useMessage } from "naive-ui";
	import { createVideoReviewWriter, getVideoReviewDetail, reviewContextChanged, reviewErrorMessage } from "api/Video/VideoReviewController";
	import type { ReviewStance, VideoReviewComment, VideoReviewDetail, VideoReviewLog } from "api/Video/VideoReviewDto";
	import { describeReviewReason, formatReviewDate, videoReviewStanceLabels } from "utils/video-review";

	const props = defineProps<{ detail: VideoReviewDetail; disabled?: boolean }>();
	const emit = defineEmits<{ invalidated: [message: string] }>();
	const write = createVideoReviewWriter();
	const message = useMessage();
	const logs = shallowRef<VideoReviewLog[]>(props.detail.logs ?? []);
	const comments = shallowRef<VideoReviewComment[]>(props.detail.comments ?? []);
	const logPage = ref(1);
	const commentPage = ref(1);
	const moreLogs = ref(false);
	const moreComments = ref(false);
	const logTotal = ref(props.detail.totalLogs);
	const commentTotal = ref(props.detail.totalComments);
	const busy = ref(false);
	const loading = ref<"logs" | "comments">();
	const error = ref("");
	const content = ref("");
	const stance = ref<ReviewStance>("neutral");
	const stances = (Object.entries(videoReviewStanceLabels) as [ReviewStance, string][]).map(([value, label]) => ({ value, label }));
	const session = computed(() => props.detail.video.highlightSessionId);
	const currentComments = computed(() => comments.value.filter(comment => comment.highlightSessionId === session.value));
	const archivedComments = computed(() => {
		const sessions = new Map<string, VideoReviewComment[]>();
		for (const comment of comments.value) {
			if (comment.highlightSessionId === session.value) continue;
			const previous = sessions.get(comment.highlightSessionId) ?? [];
			previous.push(comment);
			sessions.set(comment.highlightSessionId, previous);
		}
		return [...sessions.entries()];
	});
	const logActions: Record<string, string> = {
		approve: "通过",
		reject: "打回",
		mixedDecision: "混合决策",
		lock: "锁定",
		unlock: "解锁",
		highlight: "发起高亮",
		unhighlight: "取消高亮",
		claim: "领取",
		release: "释放租约",
		claimExpired: "租约过期",
		resubmit: "重新提交",
		discardRevision: "放弃修订",
		delete: "删除稿件",
		deleteSelf: "创作者删稿",
		removeApprovedPart: "移除已通过的分 P",
	};

	function current(result: VideoReviewDetail) {
		if (result.video.reviewVersion === props.detail.video.reviewVersion && result.video.highlightSessionId === session.value) return true;
		emit("invalidated", "稿件版本或讨论轮次已变化。请刷新查看当前状态。");
		return false;
	}

	async function pageData(target: "logs" | "comments", next: number) {
		if (loading.value || busy.value) return;
		loading.value = target;
		error.value = "";
		try {
			const result = await getVideoReviewDetail(props.detail.video.videoId, target === "logs" ? next : logPage.value, target === "comments" ? next : commentPage.value);
			if (!current(result)) return;
			if (target === "logs")
				if (!result.logs.length && next > 1) moreLogs.value = false;
				else {
					logs.value = result.logs;
					logPage.value = next;
					logTotal.value = result.totalLogs;
					moreLogs.value = canAdvance(next, result.logs.length, result.totalLogs);
				}
			else if (!result.comments.length && next > 1)
				moreComments.value = false;
			else {
				comments.value = result.comments;
				commentPage.value = next;
				commentTotal.value = result.totalComments;
				moreComments.value = canAdvance(next, result.comments.length, result.totalComments);
			}
		} catch (cause) {
			handleError(cause);
		} finally {
			loading.value = undefined;
		}
	}

	function canAdvance(page: number, length: number, total?: number) {
		return total !== undefined ? total > page * 20 : length >= 20;
	}
	moreLogs.value = canAdvance(1, logs.value.length, logTotal.value);
	moreComments.value = canAdvance(1, comments.value.length, commentTotal.value);

	function handleError(cause: unknown) {
		const detail = reviewErrorMessage(cause);
		if (reviewContextChanged(cause)) emit("invalidated", detail);
		else error.value = detail;
	}

	function targetLabel(target: string) {
		if (target === "video") return "整稿";
		if (target === "metadata") return "元数据修订";
		const [type, partId] = target.split(":");
		const index = props.detail.video.videoPart.findIndex(part => part.partId === partId);
		const part = index < 0 ? "已移除的分 P" : `P${index + 1} ${props.detail.video.videoPart[index].videoPartTitle || ""}`.trim();
		if (type === "partSource") return `${part}的换源修订`;
		if (type === "partTitle") return `${part}的标题修订`;
		return part;
	}

	async function postComment() {
		const body = content.value.trim();
		const { video } = props.detail;
		if (!body || !session.value || props.disabled || busy.value || loading.value) return;
		busy.value = true;
		error.value = "";
		try {
			await write("review/highlight/comment", {
				videoId: video.videoId,
				reviewVersion: video.reviewVersion,
				highlightSessionId: session.value,
				content: body,
				stance: stance.value,
			});
			content.value = "";
			stance.value = "neutral";
			message.success("意见已发布");
		} catch (cause) {
			handleError(cause);
			return;
		} finally {
			busy.value = false;
		}
		await pageData("comments", 1);
	}
</script>

<template>
	<NSpace vertical :wrapItem="false">
		<NAlert v-if="error" type="error">{{ error }}</NAlert>
		<NCard v-if="session || comments.length" title="高亮讨论" size="small">
			<template v-if="session">
				<NP v-if="detail.video.highlightNote" class="whitespace-pre-wrap">{{ detail.video.highlightNote }}</NP>
				<NText depth="3">本轮由 UID {{ detail.video.highlightedByUid ?? '—' }} 发起 · {{ formatReviewDate(detail.video.highlightedAt) }}</NText>
				<div v-for="(comment, index) in currentComments" :key="comment._id ?? index" class="border-b border-current/10 py-3">
					<NSpace size="small" :wrapItem="false">
						<NTag size="small" type="info">{{ videoReviewStanceLabels[comment.stance ?? 'neutral'] }}</NTag>
						<NText depth="3">{{ comment.authorUid ? `UID ${comment.authorUid}` : comment.authorUUID || '—' }} · {{ formatReviewDate(comment.createdAt) }}</NText>
					</NSpace>
					<div class="mt-1 whitespace-pre-wrap break-words">{{ comment.content }}</div>
				</div>
				<form v-if="detail.permissions.comment" class="mt-3 space-y-3" @submit.prevent="postComment">
					<NInput v-model:value="content" type="textarea" aria-label="讨论意见" placeholder="输入讨论意见" :disabled="disabled || busy" :maxlength="2000" showCount />
					<NSpace align="center" :wrapItem="false">
						<NSelect v-model:value="stance" aria-label="表态" :options="stances" :disabled="disabled || busy" class="w-36" />
						<NButton attrType="submit" type="primary" :loading="busy" :disabled="!content.trim() || disabled || !!loading">发表意见</NButton>
					</NSpace>
				</form>
			</template>
			<NCollapse v-if="archivedComments.length" class="mt-3">
				<NCollapseItem v-for="[roundId, round] in archivedComments" :key="roundId" :title="`历史讨论 · ${formatReviewDate(round[0]?.createdAt)}`" :name="roundId">
					<div v-for="(comment, index) in round" :key="comment._id ?? index" class="border-b border-current/10 py-3">
						<NText depth="3">{{ videoReviewStanceLabels[comment.stance ?? 'neutral'] }} · {{ comment.authorUid ? `UID ${comment.authorUid}` : comment.authorUUID || '—' }} · {{ formatReviewDate(comment.createdAt) }}</NText>
						<div class="whitespace-pre-wrap break-words">{{ comment.content }}</div>
					</div>
				</NCollapseItem>
			</NCollapse>
			<NSpace v-if="moreComments || commentPage > 1" class="mt-3" :wrapItem="false" align="center">
				<NButton size="small" :disabled="commentPage <= 1 || !!loading || busy" @click="pageData('comments', commentPage - 1)">上一页</NButton>
				<NText depth="3">第 {{ commentPage }} 页</NText>
				<NButton size="small" :disabled="!moreComments || !!loading || busy" @click="pageData('comments', commentPage + 1)">下一页</NButton>
			</NSpace>
		</NCard>
		<NCard title="审核时间线" size="small">
			<NTimeline v-if="logs.length">
				<NTimelineItem v-for="(log, index) in logs" :key="log._id ?? index" :title="logActions[log.action] ?? log.action" :time="formatReviewDate(log.createdAt)">
					<NText depth="3">{{ log.operatorUid ? `UID ${log.operatorUid}` : log.operatorUUID || '系统' }}<template v-if="log.reviewVersion"> · 版本 {{ log.reviewVersion }}</template></NText>
					<div v-if="describeReviewReason(log.reason)">{{ describeReviewReason(log.reason) }}</div>
					<div v-for="outcome in log.decisions" :key="outcome.target">{{ targetLabel(outcome.target) }} · {{ outcome.result === 'approve' ? '通过' : '打回' }}<template v-if="describeReviewReason(outcome.reason)"> · {{ describeReviewReason(outcome.reason) }}</template></div>
				</NTimelineItem>
			</NTimeline>
			<NEmpty v-else description="暂无审核记录" />
			<NSpace v-if="moreLogs || logPage > 1" class="mt-3" :wrapItem="false" align="center">
				<NButton size="small" :disabled="logPage <= 1 || !!loading || busy" @click="pageData('logs', logPage - 1)">上一页</NButton>
				<NText depth="3">第 {{ logPage }} 页</NText>
				<NButton size="small" :disabled="!moreLogs || !!loading || busy" @click="pageData('logs', logPage + 1)">下一页</NButton>
			</NSpace>
		</NCard>
	</NSpace>
</template>
