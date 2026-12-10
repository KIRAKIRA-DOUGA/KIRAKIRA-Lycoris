<script setup lang="ts">
	import { computed } from "vue";
	import type { VideoReviewMetadata, VideoReviewTag, VideoReviewVideo } from "api/Video/VideoReviewDto";
	import VideoReviewDescription from "components/VideoReviewDescription.vue";
	import { describeReviewReason, formatReviewDate } from "utils/video-review";

	const props = defineProps<{ video: VideoReviewVideo }>();
	const fields: { key: keyof VideoReviewMetadata; label: string }[] = [
		{ key: "title", label: "标题" },
		{ key: "description", label: "简介" },
		{ key: "videoTagList", label: "标签" },
		{ key: "videoCategory", label: "分区" },
		{ key: "copyright", label: "版权信息" },
		{ key: "originalAuthor", label: "原作者" },
		{ key: "originalLink", label: "原链接" },
		{ key: "pushToFeed", label: "推送动态" },
		{ key: "ensureOriginal", label: "原创声明" },
	];
	const comparison = computed(() => {
		const { video } = props;
		return fields.map(({ key, label }) => {
			const diff = video.metadataDiff?.find(entry => entry.field === key);
			return { key, label, online: diff ? diff.current : video[key], pending: diff?.proposed, changed: !!diff };
		});
	});
	const changedCover = computed(() => props.video.metadataDiff?.some(({ field }) => field === "coverAssetId" || field === "image") ?? false);
	const wholeReason = computed(() => describeReviewReason({
		reasonCodes: props.video.rejectReasonCodes,
		reasonDetail: props.video.rejectReasonDetail,
		reasonSnapshot: props.video.rejectReasonSnapshot,
	}));

	function labelOfTag(tag: VideoReviewTag | string) {
		if (typeof tag === "string") return tag;
		const names = tag.tagNameList ?? [];
		const local = names.find(group => group.lang.toLowerCase() === "zhs")
			?? names.find(group => ["zh", "zh-cn", "zh-hans"].includes(group.lang.toLowerCase()))
			?? names.find(group => group.lang.toLowerCase() === "other")
			?? names[0];
		return local?.tagName.find(name => name.isDefault)?.name ?? local?.tagName[0]?.name ?? `#${tag.tagId}`;
	}

	function display(value: VideoReviewMetadata[keyof VideoReviewMetadata]) {
		if (Array.isArray(value)) return value.map(labelOfTag).join("、") || "—";
		if (typeof value === "boolean") return value ? "是" : "否";
		return value || "—";
	}
</script>

<template>
	<NCard title="稿件信息" size="small">
		<div class="mb-3 text-sm">
			<NText depth="3">
				UP 主 {{ video.uploader?.userNickname || video.uploader?.username || '—' }} · UID {{ video.uploaderId ?? video.uploader?.uid ?? '—' }}
			</NText><br />
			<NText depth="3">上传 {{ formatReviewDate(video.uploadDate) }} · 编辑 {{ formatReviewDate(video.editDateTime) }}</NText>
			<NText v-if="video.submittedAt" depth="3"> · 提交 {{ formatReviewDate(video.submittedAt) }}</NText>
		</div>
		<NAlert v-if="video.lockReason && video.isLocked" type="error" class="mb-3" title="锁定理由">{{ video.lockReason }}</NAlert>
		<NAlert v-if="wholeReason" type="warning" class="mb-3" title="整稿打回理由">{{ wholeReason }}</NAlert>
		<NAlert v-if="video.pendingRevision" :type="video.pendingRevision.status === 'pending' ? 'info' : 'warning'" class="mb-3">
			{{ video.pendingRevision.status === 'pending' ? '元数据修订待审' : '元数据修订已打回' }}
			<div v-if="video.pendingRevision.reason">{{ describeReviewReason(video.pendingRevision.reason) }}</div>
		</NAlert>
		<div v-if="video.image || changedCover" class="mb-3 grid grid-cols-2 gap-3">
			<div>
				<span class="text-sm">当前封面</span>
				<img v-if="video.image" class="mt-1 aspect-video w-full rounded object-cover" :src="video.image" alt="当前封面" />
			</div>
			<div v-if="changedCover">
				<NText type="warning" class="text-sm">修订封面</NText>
				<img v-if="video.pendingRevision?.image" class="mt-1 aspect-video w-full rounded object-cover" :src="video.pendingRevision.image" alt="修订封面" />
				<NP v-else>暂无修订封面预览</NP>
			</div>
		</div>
		<dl class="divide-y divide-current/10">
			<div v-for="field in comparison" :key="field.key" class="grid grid-cols-[5rem_minmax(0,1fr)] gap-2 py-2">
				<dt><NText depth="3">{{ field.label }}</NText></dt>
				<dd class="min-w-0 whitespace-pre-wrap break-words">
					<template v-if="field.key === 'description'">
						<template v-if="field.changed">
							<div class="mb-2">
								<NTag size="small">当前</NTag>
								<VideoReviewDescription :description="typeof field.online === 'string' ? field.online : undefined" title="当前简介" />
							</div>
							<div>
								<NTag size="small" type="warning">修订</NTag>
								<VideoReviewDescription :description="typeof field.pending === 'string' ? field.pending : undefined" title="修订简介" />
							</div>
						</template>
						<VideoReviewDescription v-else :description="video.description" />
					</template>
					<template v-else-if="field.changed">
						<div class="mb-2"><NTag size="small">当前</NTag><div>{{ display(field.online) }}</div></div>
						<div><NTag size="small" type="warning">修订</NTag><div>{{ display(field.pending) }}</div></div>
					</template>
					<template v-else>{{ display(field.online) }}</template>
				</dd>
			</div>
		</dl>
	</NCard>
</template>
