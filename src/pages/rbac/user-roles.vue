<script setup lang="ts">
	const dialog = useDialog();
	const message = useMessage();

	const isEnableEditUserRole = ref(false);
	const isShowSubmitUserRolesModal = ref(false);
	const inputUid = ref<number>();
	const isUpdatingUserRole = ref(false);

	type RbacRole = GetRbacRoleResponseDto["result"];
	const rbacRole = ref<RbacRole>([]);
	const rbacRoleOption = computed(() => rbacRole.value?.map(role => {
		return {
			label: role.roleName,
			value: role.roleName,
		};
	}));

	const userRolesFormModel = ref<{
		uid?: number;
		uuid?: string;
		username?: string;
		userNickname?: string;
		userRoles?: string[];
	}>({});

	/**
	 * 通过 UID 获取一个用户的身份
	 */
	async function adminFetchUserRole() {
		const uid = inputUid.value;
		userRolesFormModel.value = { userRoles: [] };
		if (uid === undefined || uid === null) return;

		try {
			const { success, result } = await adminGetUserRolesController({ uid });
			if (inputUid.value !== uid) return;
			if (!success || result?.uid !== uid || typeof result.uuid !== "string" || !result.uuid.trim()) {
				message.error("未能核对该用户的身份信息，请重新查询");
				return;
			}
			userRolesFormModel.value = {
				uid: result.uid,
				uuid: result.uuid,
				username: result.username,
				userNickname: result.userNickname,
				userRoles: result.roles.map(role => role.roleName),
			};
		} catch {
			if (inputUid.value === uid) message.error("查询用户身份失败，请重试");
		}
	}

	/**
	 * 获取 RBAC 身份
	 */
	async function fetchRbacRole() {
		const getRbacRoleRequest: GetRbacRoleRequestDto = {
			search: {},
			pagination: {
				page: 1,
				pageSize: 1000,
			},
		};
		const rbacRoleResult = await getRbacRoleController(getRbacRoleRequest);
		if (rbacRoleResult.success)
			rbacRole.value = rbacRoleResult.result;
		else
			console.error("ERROR", "获取 RBAC 身份失败。");
	}

	/**
	 * 管理员更新用户的身份
	 */
	async function adminUpdateUserRoles() {
		const { uid, uuid, userRoles } = userRolesFormModel.value;
		if (isUpdatingUserRole.value || uid === undefined || !uuid || !userRoles) return;

		isUpdatingUserRole.value = true;

		const adminUpdateUserRoleRequest: AdminUpdateUserRoleRequestDto = {
			uid,
			uuid,
			newRoles: userRoles,
		};

		try {
			const adminUpdateUserRolesResult = await adminUpdateUserRoleController(adminUpdateUserRoleRequest);
			if (adminUpdateUserRolesResult.success) {
				isEnableEditUserRole.value = false;
				isShowSubmitUserRolesModal.value = false;
				await adminFetchUserRole();
			} else
				dialog.error({
					title: "管理员更新用户的身份失败",
					content: adminUpdateUserRolesResult.message,
					positiveText: "知道了",
				});
		} catch {
			message.error("更新用户身份请求失败，请重新查询该用户的身份");
		} finally {
			isUpdatingUserRole.value = false;
		}
	}

	onMounted(fetchRbacRole);
</script>

<template>
	<div class="container">
		<PageHeading>KIRAKIRA RBAC 用户身份管理</PageHeading>
		<NCollapse class="mlb-4">
			<NCollapseItem title="使用说明">
				<NP>KIRAKIRA RBAC 权限控制的最小单位是 API 路径。</NP>
				<NUl>
					<NLi>一个用户可以拥有多个身份</NLi>
					<NLi>一个身份可以对应多位用户</NLi>
					<NLi>一个身份可以拥有对多个 API 的访问权限</NLi>
					<NLi>一个 API 可以对应多个身份</NLi>
				</NUl>
				<NP>
					你可以查询一个用户的身份，或为其绑定或解除绑定身份。<br />
					拥有以下特殊名称的身份具有特殊效果，在绑定或解除绑定时请多加注意：
				</NP>
				<NUl>
					<NLi><b>root</b> - 拥有 RBAC 的管理权限</NLi>
					<NLi><b>adminsitrator</b> - 拥有对内容管理权限</NLi>
					<NLi><b>developer</b> - 拥有某些开发资源的访问权限</NLi>
					<NLi><b>user</b> - 普通用户</NLi>
					<NLi><b>blocked</b> - 已封禁的用户</NLi>
				</NUl>
				<NP>注意: blocked 身份与其他身份互斥</NP>
			</NCollapseItem>
		</NCollapse>
		<NFlex justify="center">
			<NInputNumber v-model:value="inputUid" placeholder="要查询的用户的 UID" :showButton="false" />
			<NButton @click="adminFetchUserRole"><template #icon><Icon name="search" /></template>查询</NButton>
		</NFlex>
		<NDivider />
		<NForm
			ref="formRef"
			:model="userRolesFormModel"
			labelPlacement="left"
			:labelWidth="160"
			class="max-is-[640px]"
		>
			<NFormItem label="用户 UID" path="uid">
				<NInputNumber :value="userRolesFormModel.uid ?? null" placeholder="查询用户后显示" :showButton="false" :disabled="true" />
			</NFormItem>
			<NFormItem label="用户名" path="username">
				<NInput :value="userRolesFormModel.username ?? ''" placeholder="查询用户后显示" :disabled="true" />
			</NFormItem>
			<NFormItem label="用户昵称" path="userNickname">
				<NInput :value="userRolesFormModel.userNickname ?? ''" placeholder="查询用户后显示" :disabled="true" />
			</NFormItem>
			<NFormItem label="启用编辑">
				<NSwitch v-model:value="isEnableEditUserRole" />
			</NFormItem>
			<NFormItem label="用户身份" path="userRoles">
				<NTransfer
					:disabled="!isEnableEditUserRole || userRolesFormModel.uid === undefined"
					v-model:value="userRolesFormModel.userRoles"
					:options="rbacRoleOption"
					sourceFilterable
					targetFilterable
				/>
			</NFormItem>
			<!-- TODO: 我想要 label 的占位又不想显示 label 文本，难道只能用 label=" " 这种不优雅的方式吗？ -->
			<NFormItem label=" ">
				<NButton :disabled="!isEnableEditUserRole || userRolesFormModel.uid === undefined" @click="isShowSubmitUserRolesModal = true">
					更新用户身份
				</NButton>
			</NFormItem>
		</NForm>

		<NModal
			v-model:show="isShowSubmitUserRolesModal"
			:maskClosable="false"
			preset="dialog"
			title="确认要更新用户的身份吗？"
			negativeText="算了"
			@positiveClick="adminUpdateUserRoles"
		>
			<NForm>
				<NFormItem label="用户 UID">
					<NInputNumber v-model:value="userRolesFormModel.uid" :showButton="false" :disabled="true" class="is-full" />
				</NFormItem>
				<NFormItem label="用户的身份将会更新为下列身份">
					<NFlex>
						<NTag v-for="role in userRolesFormModel.userRoles" :key="role">{{ role }}</NTag>
					</NFlex>
				</NFormItem>
			</NForm>
			<template #action>
				<NButton @click="isShowSubmitUserRolesModal = false">算了</NButton>
				<NButton :loading="isUpdatingUserRole" type="warning" :secondary="true" @click="adminUpdateUserRoles">确认更新</NButton>
			</template>
		</NModal>
	</div>
</template>
