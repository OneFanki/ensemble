# 包管理器分发清单模板

以下模板用于将 GitHub Releases 产物同步至常见桌面包管理器。发布新版本时替换 `version` 与对应资产的 `sha256`（由发布流水线生成的 `SHA256SUMS.txt` 提供）。

## Scoop（Windows）

在自建 bucket 仓库（例如 `OneFanki/scoop-bucket`）中创建 `bucket/ensemble.json`：

```json
{
  "version": "2.4.1",
  "description": "Multi-account browser workbench for development, permission testing, and MCP AI collaboration.",
  "homepage": "https://onefanki.github.io/ensemble/",
  "license": "MIT",
  "architecture": {
    "64bit": {
      "url": "https://github.com/OneFanki/ensemble/releases/download/v2.4.1/Ensemble-2.4.1-win-x64-setup.exe#/dl.7z",
      "hash": "<SHA256_FROM_RELEASE>"
    }
  },
  "shortcuts": [
    ["Ensemble.exe", "Ensemble"]
  ],
  "checkver": {
    "github": "https://github.com/OneFanki/ensemble"
  },
  "autoupdate": {
    "architecture": {
      "64bit": {
        "url": "https://github.com/OneFanki/ensemble/releases/download/v$version/Ensemble-$version-win-x64-setup.exe#/dl.7z"
      }
    }
  }
}
```

用户安装命令：

```powershell
scoop bucket add onefanki https://github.com/OneFanki/scoop-bucket
scoop install onefanki/ensemble
```

## Homebrew Cask（macOS）

在 tap 仓库（例如 `OneFanki/homebrew-tap`）中创建 `Casks/ensemble.rb`：

```ruby
cask "ensemble" do
  arch arm: "arm64", intel: "x64"

  version "2.4.1"
  sha256 arm: "<ARM64_DMG_SHA256>",
         intel: "<X64_DMG_SHA256>"

  url "https://github.com/OneFanki/ensemble/releases/download/v#{version}/Ensemble-#{version}-mac-#{arch}.dmg",
      verified: "github.com/OneFanki/ensemble/"
  name "Ensemble"
  desc "Multi-account browser workbench for development and testing"
  homepage "https://onefanki.github.io/ensemble/"

  app "Ensemble.app"

  zap trash: [
    "~/Library/Application Support/Ensemble",
    "~/Library/Preferences/com.onefanki.ensemble.plist",
    "~/Library/Saved Application State/com.onefanki.ensemble.savedState",
  ]
end
```

用户安装命令（由于未购置 Apple 公证证书，安装时附带 `--no-quarantine` 可省去首次右键打开步骤）：

```bash
brew tap onefanki/tap
brew install --cask --no-quarantine ensemble
```
