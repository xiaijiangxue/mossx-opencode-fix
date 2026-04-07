# GitHub Actions 构建配置指南

本项目已配置 GitHub Actions 自动构建工作流，支持以下平台：

- **macOS**: Apple Silicon (M1/M2/M3/M4) 和 Intel x64
- **Windows**: x64
- **Linux**: x64 (AppImage 和 DEB)

## 工作流说明

### 1. CI 工作流 (`ci.yml`)
- **触发条件**: Push 或 PR 到 main/master 分支
- **功能**: 代码检查、类型检查、测试运行

### 2. 构建工作流 (`build.yml`)
- **触发条件**:
  - Push 到 main/master 分支
  - Push 以 `v` 开头的 tag（如 `v0.3.9`）
  - 手动触发
- **功能**: 构建所有平台的安装包并上传 artifact

### 3. 发布工作流 (`release.yml`)
- **触发条件**: Push 以 `v` 开头的 tag
- **功能**: 构建签名版本并创建 GitHub Release

## 快速开始

### 无签名构建（测试用）

直接推送代码到 main 分支即可触发构建：

```bash
git push origin main
```

### 手动触发构建

1. 进入 GitHub 仓库页面
2. 点击 **Actions** 标签
3. 选择 **Build CodeMoss** 工作流
4. 点击 **Run workflow** 按钮

### 发布新版本

```bash
# 创建并推送 tag
git tag v0.4.0
git push origin v0.4.0
```

这会自动：
1. 构建所有平台的安装包
2. 创建 GitHub Release
3. 上传安装包到 Release

## macOS 代码签名配置（可选）

如果需要签名和公证 macOS 应用，请配置以下 GitHub Secrets：

### 必需的 Secrets

| Secret 名称 | 说明 |
|------------|------|
| `APPLE_CERTIFICATE_BASE64` | Apple 开发者证书（P12 格式）的 Base64 编码 |
| `APPLE_CERTIFICATE_PASSWORD` | 证书密码 |
| `KEYCHAIN_PASSWORD` | 临时 keychain 密码（随机字符串即可） |
| `CODESIGN_IDENTITY` | 代码签名身份，如 `Developer ID Application: Your Name (TEAM_ID)` |
| `NOTARY_PROFILE` | NotaryTool 配置文件名称 |
| `APPLE_ID` | Apple ID 邮箱 |
| `APPLE_APP_SPECIFIC_PASSWORD` | Apple 应用专用密码 |
| `APPLE_TEAM_ID` | Apple 开发者团队 ID |

### 导出证书为 Base64

```bash
# 将 P12 证书转换为 Base64
base64 -i YourCertificate.p12 -o certificate.txt

# 复制内容到 GitHub Secret
cat certificate.txt | pbcopy
```

### 创建 NotaryTool 配置文件

在本地 Mac 上运行：

```bash
xcrun notarytool store-credentials "CodeMoss-Notarize" \
  --apple-id "your@email.com" \
  --team-id "YOURTEAMID" \
  --password "xxxx-xxxx-xxxx-xxxx"
```

## 获取构建产物

### 从 Actions 页面下载

1. 进入 **Actions** 页面
2. 点击已完成的工作流运行
3. 在 **Artifacts** 部分下载所需平台的构建产物

### 从 Releases 页面下载

发布版本后，安装包会自动上传到 Releases 页面：

1. 进入 **Releases** 页面
2. 找到对应版本
3. 下载所需平台的安装包

## 构建产物说明

| 平台 | 文件格式 | 说明 |
|------|---------|------|
| macOS ARM64 | `.dmg` | M1/M2/M3/M4 芯片 |
| macOS x64 | `.dmg` | Intel 芯片 |
| Windows | `.exe`, `.msi` | 安装程序 |
| Linux | `.AppImage`, `.deb` | 便携版和 Debian 包 |

## 故障排除

### 构建失败

1. 检查 Actions 日志中的错误信息
2. 确保所有依赖都正确安装
3. 如果是签名失败，检查 Secrets 配置

### macOS 签名问题

- 确保证书有效期
- 确保 Apple ID 和应用专用密码正确
- 检查 Team ID 是否正确

### 需要帮助？

提交 Issue 到 GitHub 仓库，包含：
- 构建日志
- 复现步骤
- 预期行为
