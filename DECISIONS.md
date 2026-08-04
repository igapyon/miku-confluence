---
purpose: ai-agent-decisions
read_when:
  - before_starting_work
  - when_making_decision
  - when_looping_or_repeating_work
update_when:
  - important_decision_is_made
  - option_is_rejected
  - work_is_deferred
---

# Decisions

This file records important decisions for the AI agent.
Read this before making or revisiting decisions, especially when the work seems to loop.

## 2026-08-03: 10 main applicationとして開始する

理由:
製品の意味をTypeScript / Node.jsのProduct Coreに置き、CLIを薄いentrypoint、Confluence REST API v2をadapterとして分離するため。

影響:
Jira、Web App、Agent Skills、MCPは初期リポジトリの実装範囲に含めない。必要になった場合は下流層または別プロジェクトとして判断する。

## 2026-08-03: read-only MVPを最初の実装マイルストーンにする

理由:
認証、HTTPエラー、カーソルページング、JSON出力契約を、リモート状態を変更せずに先に安定させられるため。

影響:
read-onlyの最初の縦切りとして `page.export-subtree` を実装する。その内部で認証、HTTP、page取得、cursor paginationを安定させた後、`space.list/get` と `page.list/get`を同じ操作カタログへ公開する。`page.create/update` は次段階、`page.delete` は独立した安全ゲートを設計した後に実装する。

## 2026-08-03: 操作カタログとJSON envelopeを公開境界にする

理由:
人間、スクリプト、AI agent、将来のadapterが同じ操作名、入力schema、結果、diagnosticsを利用できるため。

影響:
CLIは `operations list`、`operations describe <operation>`、`call <operation> --input <file>` を基本形とし、stdoutを安定したJSON専用にする。進捗や秘匿済み通信情報はstderrへ出す。

## 2026-08-03: 認証情報と書込み権限を実行環境で管理する

理由:
APIトークンやメールアドレスをソース、生成物、ログへ混入させず、意図しない書込みを防ぐため。

影響:
初期ローカルCLIは環境変数によるメールアドレスとAPIトークンを用いる。既定はread-onlyとし、書込みはdry-runと明示的な権限許可を要求する。公開配布前にはOAuth 2.0 (3LO)を再評価する。

## 2026-08-03: 初期の姉妹参照を2種類に分ける

理由:
同層のmiku-soft構造と、ネットワークAPI CLIの安全設計の両方を確認するため。

影響:
`../miku-readfile` をcore/CLI/diagnostics/bundle構造の参照、`../backlog-api` を操作カタログ、dry-run、権限、秘匿済みverbose出力の参照として利用する。どちらも丸ごとコピーしない。

## 2026-08-03: API v2 snapshot exportを最初の縦切りにする

理由:
Markdown変換より先にAPIレスポンスとstorage本文を情報を落とさず保存すれば、ネットワーク取得と表現変換を分離し、変換未対応要素があっても再取得なしで改善できるため。

影響:
最初の利用可能なWorkflowはIssue #4の `page.export-subtree` とする。その前にWorkflowが利用する最小のAPI v2忠実操作を公開する。Issue #2のMarkdown変換はsnapshotを入力とし、Confluence APIへ直接アクセスしない。

## 2026-08-03: snapshotの物理pathとページ階層を分離する

理由:
title変更やページ移動で大量のdirectory renameを発生させず、pageの同一性と現在の親子関係を別々に表現するため。

影響:
page artifactは `pages/<pageId>/` に保存し、親子関係、depth、表示順は `tree.json` に記録する。attachmentもattachment ID主体で保存し、元filenameはmetadataとして保持する。

## 2026-08-03: subtree走査には非deprecatedのdirect-childrenを使う

理由:
Confluence REST API v2の `GET /pages/{id}/children` はdeprecatedであり、新規実装の基盤にできないため。

影響:
`GET /pages/{id}/direct-children` をcursor paginationし、pageからpageへ続く親子関係を再帰する。非page contentは黙って捨てずdiagnosticsへ記録する。

## 2026-08-03: CLI本体をこのリポジトリの製品境界にする

理由:
CLIとAgent SkillやMCPでは配布、実行権限、prompt、安全性、更新周期が異なるため。

影響:
このPLANにはCLI、Product Core、Confluence REST API v2 Adapter、Workflow、runtime、bundleを含める。`miku-confluence-skills`、Agent Skill、MCPは別途設計し、このリポジトリの初期実装へ含めない。

## 2026-08-03: API v2忠実層とWorkflow層を分離する

理由:
Confluence APIの意味を予測可能に保ちながら、subtree exportのような複数requestとfilesystemを伴う利便機能を追加するため。

影響:
`api.v2.<operationId>` は公式OpenAPIのpath、query、body、responseを1 requestで忠実に公開する。`page.export-subtree` は忠実操作だけを合成し、具象endpointを直接組み立てない。list operationは1 cursor pageだけを返し、全件取得は呼出し側またはWorkflowのbounded iteratorが担当する。

## 2026-08-03: OpenAPI生成物へreviewed policy overlayを重ねる

理由:
schemaとoperation metadataは公式仕様から追跡可能にしつつ、deprecated、experimental、app-only、書込み・削除などを無審査で実行可能にしないため。

影響:
OpenAPI由来metadataと手書きの実行policyを分離する。policyのないoperationは実行可能なcatalogへ登録せず、各operationにcoverage状態、mutation分類、許可、header allowlist、安全上限を要求する。

## 2026-08-03: snapshot v1はrootを必ず含み、既存出力を置換しない

理由:
選択したrootを含まないsubtree exportは意味と完全性判定が曖昧になり、既存pathの再利用は誤削除や旧artifact混在の危険を生むため。

影響:
`page.export-subtree` はrootを常に含み、v1に `includeRoot` optionを設けない。`includeAttachments` の既定値はfalseとする。出力pathは空directoryを含めて存在したら拒否し、再exportでは新しい出力先を指定する。

## 2026-08-03: snapshotへ解決後のscopeとlimitsを記録する

理由:
最小入力で既定値を省略しても、どの範囲と安全上限でexportされたかをartifact単体で再現・監査できるようにするため。

影響:
入力fixtureは必須値だけを含められるが、`export.json` は `maxDepth`、attachment有無、全resource limit、timeoutを実効値で必ず記録する。

## 2026-08-03: catalog discoveryとoperation実行可否を分離する

理由:
Phase 1でOpenAPI mappingとpolicyを確認できるようにしつつ、executor testが完了していないoperationを呼出し可能にしないため。

影響:
`operations list/describe` はreview済みの `planned`、`implemented`、`excluded` entryを表示する。`call` は `implemented` だけを許可し、既知だが未実装のoperationはcredentialやnetworkへ触れる前に `OPERATION_NOT_IMPLEMENTED` で拒否する。

## 2026-08-03: Phase 1はcatalog-only CLIとして完結させる

理由:
OpenAPI追跡、policy review、CLI stream契約を実API認証やnetwork transportから独立して検証でき、未実装endpointを誤って呼び出す余地をなくせるため。

影響:
Phase 1では `--help`、`--version`、`operations list`、`operations describe` とplanned operationの安全な拒否だけを実装する。API v2 executor、credential読込み、HTTP request、snapshot filesystem書込みはPhase 2以降まで入れない。

## 2026-08-03: API responseはlossless JSONで扱う

理由:
Confluence OpenAPIにはJavaScriptの安全な整数範囲を超え得る `int64` があり、通常の `JSON.parse` と `JSON.stringify` だけでは未知フィールド内の数値表現を壊し得るため。

影響:
`lossless-json` をruntime dependencyとして採用し、API responseのparseとCLI JSON出力に使う。catalogやdiagnosticsを含むenvelopeも同じserializerを通す。API responseはlocal DTOへ投影しない。

## 2026-08-03: transportはinjected fetchを必須にする

理由:
テナント（接続先Confluenceサイト）のcredentialやnetworkへ通常testが触れず、request構築・timeout・header・エラー処理を完全にfake transportで検証できるため。

影響:
adapter executorはfetch実装を引数で受ける。productionのCLI wiringはPhase 3で `globalThis.fetch` を明示注入する。normal redirectはmanual、retryはなしとし、environment permissionをadapterでも再検査する。

## 2026-08-03: API faithful callとcursor iterationを分離する

理由:
一つの公式operationを一つのHTTP requestとして予測可能に保ちつつ、subtree exportだけが必要とする複数cursor pageの走査へ安全上限、origin検査、collection path検査、cycle検出を集中させるため。

影響:
初期4 API v2 operationはPhase 3で `implemented` とし、CLI `call` は各invocationで一度だけrequestする。`collectCursorPages` はWorkflow専用のinjected iteratorであり、API faithful callに全件取得を隠蔽しない。

## 2026-08-03: Phase 4はpage-only snapshotを先に確定する

理由:
page metadata、storage本文、page-to-page階層の取得・保存・完全性をattachment downloadより独立して検証し、出力契約を小さく確定するため。

影響:
`page.export-subtree` は公開API operation port経由でbreadth-firstにpageを取得し、`pages/<pageId>/`、`tree.json`、`export.json` をstagingからatomicに確定する。`includeAttachments: true` はPhase 5まで明示的に拒否し、成功したpage-only exportをattachment未取得のために不完全とは扱わない。

## 2026-08-04: attachment download linkはsnapshotへ保存しない

理由:
Confluence attachment downloadでは短命な署名付きqueryを含むredirect URLが返り得るため、snapshotやdiagnosticsに残すとcredential相当の情報を持ち出す危険があるため。

影響:
添付metadataのknown download-link fieldsは固定文字列へredactする。初回linkはConfluence originだけを許可し、cross-origin redirectはcredentialなしで最大5回までfollowする。binaryはmemoryへ全量展開せず、attachment directory内のtemporary fileへstreamしてhash・byte上限を検査する。

## 2026-08-04: 配布検査はbundle・runtime・package manifestを分ける

理由:
CLI bundle、import用runtime、npm packageでは失敗様式が異なり、catalogだけのbundle smokeではAPI・Workflow contractやpackageの不要ファイル混入を検出できないため。

影響:
bundleはAPI faithful operationとWorkflowのcredential不要dry-runで確認する。runtimeはESM importとWorkflow dry-runで確認する。packageはJSON manifestを検査し、source archiveはcommitted `HEAD`からignored work areaに生成する。

## 2026-08-04: Markdownはcomplete snapshotから作る派生ビューにする

理由:
Confluence storage形式にはMarkdownへ1対1に写らないmacroや拡張要素があり、変換結果を正本にすると復元不能な情報欠落を隠してしまうため。

影響:
`snapshot.export-markdown` はcompleteなAPI v2 snapshotだけを入力とし、ネットワーク・環境変数・credentialへ触れない。出力はpage ID主体のdirectory、`page.md`、machine-readable sidecar、copied attachmentだけで構成する。未対応storage要素は黙って削除せず、`confluence-storage` fenceとdiagnosticで明示し、`body.storage.xml`を正本として残す。

## 2026-08-04: OpenAPIのcheckは取得時刻ではなく仕様内容を比較する

理由:
チェックごとに実行時刻を生成metadataへ埋め込むと、公式仕様が同一でも必ず差分になり、maintenance signalとして機能しないため。

影響:
`check:openapi` はcommitted generated fileの`retrievedAt`を保ったまま公式sourceからmetadataを再計算し、仕様内容の差分だけを検出する。`update:openapi`は明示的な更新時だけ新しい取得時刻を記録する。

## 2026-08-04: Space/Pageの横断readはAPI忠実層へ追加する

理由:
subtree exportのための個別page取得だけでは、見えるSpaceの列挙、Spaceの確認、Space横断のPage検索を同じCLI契約で実行できないため。

影響:
`getSpaces`、`getSpaceById`、`getPages`、`getPagesInSpace`を一requestだけを行うREAD operationとして公開する。list responseのcursorを自動追跡せず、paginationは既存のAPI faithful / Workflow層の境界を維持する。OpenAPIの`int64` filter arrayはJavaScript numberへ変換せずdecimal stringで受け、同じ名前のrepeated query parameterで送る。

## 2026-08-04: Labelのdiscoverとlabel-page readを一対にする

理由:
label IDを必要とする`GET /labels/{id}/pages`だけでは、呼出し側が安全なlabel IDを発見できず、API v2のlabel絞込みを完結できないため。

影響:
`getLabels`と`getLabelPages`を同時にREAD operationとして公開する。前者のOpenAPIにある`sort`のschema anomalyは`LabelSortOrder`へreviewed overrideし、label IDと`space-id` filterはdecimal stringを維持する。`getLabelPages`はOpenAPIのmaxItems 100をrequest builderで検証する。

## 2026-08-04: Page/Space label relationを独立したread operationにする

理由:
label一覧からPageを探すだけでなく、既知のPageまたはSpaceにどのlabelが付いているかを、responseを過剰に取得せず確認する必要があるため。

影響:
`getPageLabels`と`getSpaceLabels`を一requestだけを行うREAD operationとして追加する。endpoint固有のprefix enumは公式schemaを保ち、両endpointのsource `sort` schema anomalyだけを`LabelSortOrder`のreviewed overrideで補正する。list cursorは他のAPI-faithful listと同様に自動追跡しない。

## 2026-08-04: Attachment/Label relationも対称なread operationにする

理由:
snapshot exportで取得済みのattachment metadataからlabelを確認し、labelから関連attachmentを列挙するためには、双方を同じAPI-faithful contractで公開する必要があるため。

影響:
`getAttachmentLabels`と`getLabelAttachments`を一requestだけを行うREAD operationとして追加する。前者のsource `sort` schema anomalyは`LabelSortOrder`へreviewed overrideし、後者は公式`AttachmentSortOrder`を使う。接続先サイトにattachmentがない場合でも、labelからattachmentのlistをlive smoke対象とする。

## 2026-08-04: BlogpostはPageと同じread-only基礎操作から追加する

理由:
ConfluenceのblogpostはPageとは別resourceだが、一覧でIDを発見して個別本文を取得する基本利用は同じであり、独自のWorkflowを先に作る必要がないため。

影響:
`getBlogPosts`と`getBlogPostById`を一requestだけを行うREAD operationとして追加する。blogpost IDとspace ID filterはdecimal stringとして保持し、body formatを含むofficial query schemaは変換せず公開する。blogpostのexport/Markdown変換/書込みは別Phaseまで開始しない。

## 2026-08-04: Blogpost/Label relationをread-only content coverageの終端にする

理由:
Page、Blogpost、Attachment、Labelの主要な発見・分類関係が揃えば、Issue #3へ進む前のread-only content coverageとして十分だから。

影響:
`getBlogPostLabels`と`getLabelBlogPosts`を一requestだけを行うREAD operationとして追加する。Blogpost labelのsource `sort` schema anomalyは`LabelSortOrder`へreviewed overrideする。Phase 14のCustom Content基礎read後は、新しいWorkflow要件がない限りlikes、comments、properties、versionsなどへcoverageを拡張しない。

## 2026-08-04: Custom Content基礎readでread-only拡張を終了する

理由:
type指定listとID getがあればCustom Contentの基礎発見は可能であり、space専用listや各relationを先に網羅することはIssue #3のMarkdown更新に寄与しないため。

影響:
`getCustomContentByType`と`getCustomContentById`を一requestだけを行うREAD operationとして追加する。global listが`space-id`を受けるため`getCustomContentByTypeInSpace`はdeferredとする。likes、comments、properties、versions、classification、operations、残るCustom Content relationは具体的Workflow要件まで追加せず、次はwritable subsetの規範化へ移る。

## 2026-08-04: writable profile v1は完全bodyをfail closedで判定する

理由:
Markdownで変更した箇所だけをStorage XMLへ差し戻す安全なfragment patch APIはなく、未対応macroやlayoutを含むbodyを部分的に再生成すると、正本の情報を黙って失う可能性があるため。

影響:
`miku-confluence.markdown-storage-profile/v1`はparagraph、heading、基本inline、単純list/quote/code/table、credentialなしのabsolute HTTPS linkだけを双方向対象にする。完全なbase Storage bodyのどこかに未対応要素、属性、内部Page参照、attachment、imageがあればpage全体をexport-onlyにする。先頭H1は現titleとの照合用envelopeであり、title変更は行わない。

## 2026-08-04: update準備は構造同値性とcontent-addressed planで判定する

理由:
Markdown marker、blank line、XML aliasの違いを更新と誤認せず、同時にlink target、code、list、tableなどの意味の欠落を文字列比較より厳しく検出する必要があるため。

影響:
versioned normalized treeで`M0`対`Mw`と`Mw`対`Mc`を比較する。前者が同値ならno-op、後者がmaterial differenceまたはinvalidならblockedとする。artifactはexact byte SHA-256、normalized treeとplanはRFC 8785 canonical JSONのSHA-256で結び、planにはtimestamp、absolute path、credentialを含めない。Phase 16はこの契約をoffline実装し、PUTはPhase 17以降まで追加しない。

## 2026-08-04: tenantは初出で接続先Confluenceサイトと併記する

理由:
SaaS内部用語だけでは、利用者が普段意識しているAtlassian siteとの対応が分かりにくいため。

影響:
文書の初出では「テナント（接続先Confluenceサイト）」と書き、同じ文脈の後続では「接続先サイト」と短縮する。

## 2026-08-04: Phase 16のprepareはlocal-onlyのimmutable review artifactに固定する

理由:
MarkdownからStorage XMLへの表現変換と、実際の接続先Confluenceサイトへのmutationを
同一操作にすると、変換の妥当性確認と認証・競合・確認の安全性を独立に検証できないため。

影響:
`page.prepare-markdown-update` はcomplete snapshotとnon-symbolic-link working
Markdownだけを読み、atomicな新規output directoryへplanとreview artifactを作る。
`update`、`no-op`、`blocked`を判定するが、環境変数、credential、fetch、network、PUTを
使用しない。next phaseの`api.v2.updatePage`はfake transportでmutation permissionと
confirmationを先に固め、実際のapplyはその後のPhase 18まで分離する。

## 2026-08-04: Phase 17のupdatePageはguarded API operationに留める

理由:
Confluence Page更新のrequest body、permission、confirmation、transport failureを
Markdown planの妥当性や再取得処理と同時に導入すると、安全境界と原因を分離して
検証できないため。

影響:
`api.v2.updatePage` は公式OpenAPIのJSON request bodyを生成metadataから検証し、
`UPDATE` permissionと`--confirm-destructive`を要求して一回だけPUTする。dry-runは
candidate bodyを出力せずnetworkへ接続しない。retry、merge、plan読込み、再取得、
postconditionは実装せず、Phase 18の`page.apply-markdown-update`だけがそれらを合成する。

## 2026-08-04: applyはplan digest確認とpre/postcondition readを一つのWorkflowに閉じる

理由:
prepare後のpage versionまたはStorage XMLが変化した場合に古いcandidateを送ること、
またはPUT成功応答だけでサーバー側の最終表現を正しいと扱うことを避けるため。

影響:
`page.apply-markdown-update` は利用者が明示したexact plan digestと全artifact digestを
credential解決前に検証する。eligible updateだけが`UPDATE`と
`--confirm-destructive`の下でprecondition GET、one PUT、postcondition GETを行う。
`no-op`はrequest count 0、競合はPUT前に停止し、PUT後の差異または不確定失敗は
attempt artifactを残して`unresolved`とする。retry、merge、working Markdown上書きはしない。

## 2026-08-04: 新規Page作成はchild-pageのimmutable planとpost-POST再取得に限定する

理由:
Confluenceの新規Page作成でspace、親page、title、本文のどれかをapply時に差し替えると、
利用者がreviewした対象と異なる場所へ内容を作成しうる。root-level作成の既定も呼出し側に
とって意図が判別しづらいためである。

影響:
`api.v2.createPage`は公式`POST /pages`を一回だけ実行する`CREATE` guarded operationと
し、`page.prepare-markdown-create`はdecimal space ID、parent page ID、title、Storage候補を
digest-bound immutable planへ固定する。`page.apply-markdown-create`はexact plan/artifact
digest確認後に一回だけPOSTし、返されたpage IDをStorage XMLで再取得する。タイトルまたは
構造同値性が一致しない場合、またはPOST結果が不確定な場合はretry/mergeせずattemptを
`unresolved`で保存する。root-level createとworking Markdown上書きは対象外とする。

## Harness Operations Decisions

- まだありません。
