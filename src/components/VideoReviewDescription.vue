<script setup lang="ts">
	import { computed, h, ref, type VNode } from "vue";
	import { useThemeVars } from "naive-ui";

	const props = withDefaults(defineProps<{ description?: string; title?: string }>(), { title: "视频简介" });
	const showPreview = ref(false);
	const theme = useThemeVars();
	type RenderedNode = string | VNode;

	const blockTags: Readonly<Record<string, string>> = {
		paragraph: "p",
		blockquote: "blockquote",
		bulletList: "ul",
		listItem: "li",
	};
	const markTags: Readonly<Record<string, string>> = {
		bold: "strong",
		italic: "em",
		underline: "u",
		strike: "s",
		code: "code",
	};

	function readObject(value: unknown): Record<string, unknown> | undefined {
		if (value && typeof value === "object" && !Array.isArray(value))
			return value as Record<string, unknown>;
	}

	const documentContent = computed<unknown[]>(() => {
		const value = props.description;
		if (!value?.trim()) return [];
		try {
			const document = readObject(JSON.parse(value));
			if (document?.type === "doc")
				return Array.isArray(document.content) ? document.content : [];
		} catch {
			// 旧稿可能直接保存了普通文本。
		}
		return [{ type: "paragraph", content: [{ type: "text", text: value }] }];
	});

	function linkAddress(value: unknown) {
		if (typeof value !== "string") return;
		try {
			const url = new URL(value.trim());
			if (["http:", "https:", "mailto:", "tel:"].includes(url.protocol)) return url.href;
		} catch {
			// 相对链接在管理端无法沿用公开视频页的地址。
		}
	}

	function renderText(text: string, marks: unknown, interactive: boolean): RenderedNode {
		let content: RenderedNode = text;
		if (!Array.isArray(marks)) return content;
		for (const value of [...marks].reverse()) {
			const mark = readObject(value);
			if (typeof mark?.type !== "string") continue;
			const type = mark.type;
			const attrs = readObject(mark.attrs);
			if (Object.hasOwn(markTags, type))
				content = h(markTags[type], [content]);
			else if (type === "link") {
				const href = linkAddress(attrs?.href);
				if (href)
					content = interactive
						? h("a", { class: "description-link", href, target: "_blank", rel: "noopener noreferrer nofollow" }, [content])
						: h("span", { class: "description-link" }, [content]);
			} else if (type === "textColor") {
				const color = attrs?.color;
				if (typeof color === "string" && CSS.supports("color", color))
					content = h("span", { style: { color } }, [content]);
			}
		}
		return content;
	}

	function renderNodes(content: unknown, interactive: boolean, depth = 0): RenderedNode[] {
		if (!Array.isArray(content) || depth > 64) return [];
		return content.flatMap((value: unknown) => {
			const node = readObject(value);
			if (typeof node?.type !== "string") return [];
			const type = node.type;
			if (type === "text") return typeof node.text === "string" ? [renderText(node.text, node.marks, interactive)] : [];
			if (type === "hardBreak") return [h("br")];
			if (type === "horizontalRule") return [h("hr")];
			if (type === "thumbVideo") return [h("span", { class: "description-video-card" }, "视频卡片")];

			const children = renderNodes(node.content, interactive, depth + 1);
			const attrs = readObject(node.attrs);
			if (type === "codeBlock") return [h("pre", [h("code", children)])];
			if (type === "heading") {
				const level = attrs?.level;
				return [h(typeof level === "number" && Number.isInteger(level) && level >= 1 && level <= 6 ? `h${level}` : "h2", children)];
			}
			if (type === "orderedList") {
				const start = attrs?.start;
				return [h("ol", { start: typeof start === "number" && Number.isSafeInteger(start) ? start : undefined }, children)];
			}
			return Object.hasOwn(blockTags, type) ? [h(blockTags[type], children)] : children;
		});
	}

	const hasDescription = computed(() => {
		const nodes = [...documentContent.value];
		while (nodes.length) {
			const node = readObject(nodes.pop());
			if (!node) continue;
			if (typeof node.text === "string" && node.text.trim() || node.type === "thumbVideo" || node.type === "horizontalRule")
				return true;
			if (Array.isArray(node.content))
				nodes.push(...node.content);
		}
		return false;
	});

	function DescriptionContent({ interactive }: { interactive: boolean }) {
		return h("div", {
			class: "description-content",
			style: { "--description-accent": theme.value.primaryColor },
		}, renderNodes(documentContent.value, interactive));
	}
</script>

<template>
	<div v-if="hasDescription" class="description-preview">
		<div class="description-excerpt">
			<DescriptionContent :interactive="false" />
		</div>
		<button
			class="description-trigger"
			type="button"
			:style="{ color: theme.primaryColor }"
			:aria-label="`预览${title}`"
			aria-haspopup="dialog"
			@click="showPreview = true"
		>
			<span>预览</span>
		</button>
	</div>
	<span v-else>—</span>

	<NModal v-model:show="showPreview" preset="card" :title="title" style="width: min(44rem, calc(100% - 2rem));">
		<div class="description-full">
			<DescriptionContent :interactive="true" />
		</div>
	</NModal>
</template>

<style scoped>
	.description-preview {
		position: relative;
		border-radius: 6px;
	}

	.description-preview:hover {
		background-color: color-mix(in srgb, currentColor 5%, transparent);
	}

	.description-excerpt {
		max-height: 6em;
		overflow: hidden;
		padding-inline-end: 3.25rem;
	}

	.description-trigger {
		position: absolute;
		inset: 0;
		display: flex;
		justify-content: flex-end;
		align-items: start;
		padding-inline-end: 0.5rem;
		border-radius: inherit;
		background: none;
		cursor: pointer;
	}

	.description-trigger:focus-visible {
		outline: 2px solid currentColor;
		outline-offset: 2px;
	}

	.description-full {
		max-height: 65vh;
		overflow-y: auto;
	}

	:deep(.description-content) {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	:deep(.description-content > * + *) {
		margin-top: 0.5em;
	}

	:deep(.description-content p:empty) {
		min-height: 1em;
	}

	:deep(.description-content :is(h1, h2, h3, h4, h5, h6)) {
		font-weight: 600;
	}

	:deep(.description-content h1) {
		font-size: 1.5em;
	}

	:deep(.description-content h2) {
		font-size: 1.25em;
	}

	:deep(.description-content ul) {
		list-style: disc;
		padding-inline-start: 1.5em;
	}

	:deep(.description-content ol) {
		list-style: decimal;
		padding-inline-start: 1.5em;
	}

	:deep(.description-content blockquote) {
		border-inline-start: 3px solid color-mix(in srgb, currentColor 25%, transparent);
		padding-inline-start: 0.75em;
	}

	:deep(.description-content :is(code, pre, .description-video-card)) {
		border-radius: 4px;
		background-color: color-mix(in srgb, currentColor 8%, transparent);
	}

	:deep(.description-content code) {
		padding-inline: 0.25em;
	}

	:deep(.description-content pre) {
		overflow-x: auto;
		padding: 0.75em;
		white-space: pre;
	}

	:deep(.description-content pre code) {
		padding: 0;
		background: none;
	}

	:deep(.description-content .description-link) {
		color: var(--description-accent);
	}

	:deep(.description-content a.description-link:hover) {
		text-decoration: underline;
	}

	:deep(.description-content .description-video-card) {
		padding: 0.15em 0.5em;
	}
</style>
