/** Every icon in Azure-PlantUML 2.2.0, by the folder its file is in. Spelled as the library spells them. */
export const azureFolders: Record<string, string> = {
  AIMachineLearning: `
    AzureBatchAI AzureBotService AzureCognitiveServices AzureMachineLearningService AzureMachineLearningStudio
    AzureMachineLearningStudioClassic AzureMachineLearningStudioWebServicePlan AzureMachineLearningStudioWorkspace
    AzureTranslatorText MicrosoftGenomics`,
  Analytics: `
    AzureAnalysisServices AzureDataCatalog AzureDataExplorer AzureDataLakeStoreGen1 AzureDatabricks AzureEventHub
    AzureEventHubCluster AzureHDInsightCluster AzureLogAnalyticsWorkspace AzurePowerBIEmbedded AzurePurviewAccount
    AzureStreamAnalyticsJob AzureSynapseAnalytics PowerBI`,
  Blockchain: `
    AzurBlockchainMember AzurBlockchainService AzurBlockchainTokenService AzureBlockchainConnection
    AzureBlockchainConsortium`,
  Compute: `
    AzureAppService AzureAppServicePlan AzureAppServicePlanLinux AzureAutomanagedVirtualMachine AzureAvailabiltySet
    AzureBatch AzureBatchAccount AzureCloudServices AzureContainerService AzureDisk AzureDiskEncryptionSet AzureDiskSnapshot
    AzureFunction AzureImageClassic AzureImageDefinition AzureImageVersion AzureMeshApplication AzureServerFarm
    AzureServiceFabric AzureSharedImageGallery AzureSpringCloud AzureVirtualDesktop AzureVirtualDesktopApplicationGroup
    AzureVirtualDesktopHostPool AzureVirtualDesktopWorkspace AzureVirtualMachine AzureVirtualMachineClassic
    AzureVirtualMachineScaleSet AzureWebSlot AzureWebTest AzureWorkspace`,
  Containers: `
    AzureContainerApp AzureContainerInstance AzureContainerRegistry AzureKubernetesService AzureServiceEnvironment`,
  Databases: `
    AzureCosmosDb AzureDataBricks AzureDataExplorerCluster AzureDataFactory AzureDatabaseForMariaDB AzureDatabaseForMySQL
    AzureDatabaseForPostgreSQL AzureDatabaseMigrationService AzureInstancePool AzureManagedDatabase AzureRedisCache
    AzureSSISLiftAndShift AzureSql AzureSqlDataWarehouse AzureSqlDatabase AzureSqlElasticPool AzureSqlManagedInstance
    AzureSqlServer AzureSqlStretchDatabase AzureSqlVirtualMachine AzureVirtualCluster`,
  DevOps: `
    AzureApplicationInsights AzureArtifacts AzureBoards AzureDevOps AzureDevOpsOrganisation AzureDevTestLabs
    AzureLabServices AzurePipelines AzureRepos AzureTestPlans`,
  General: `
    Azure AzureWorkbook AzureWorkflow`,
  Health: `
    DICOMService FHIRService HealthDataServices MedTechService`,
  Identity: `
    AzureActiveDirectory AzureActiveDirectoryB2C AzureActiveDirectoryConnectHealth AzureActiveDirectoryDomainServices
    AzureActiveDirectoryGroup AzureActiveDirectoryIdentityProtection AzureActiveDirectoryRolesAndAdministrators
    AzureActiveDirectoryUser AzureAppRegistration AzureEnterpriseApplication AzureIdentityGovernance AzureManagedIdentity`,
  Integration: `
    AzureBizTalk AzureEventGrid AzureEventGridDomain AzureEventGridSubscription AzureEventGridTopic AzureIntegrationAccount
    AzureLogicApps AzurePartnerTopic AzureServiceBus AzureServiceBusQueue AzureServiceBusTopic AzureSystemTopic`,
  InternetOfThings: `
    AzureDeviceProvisioningService AzureDigitalTwins AzureIoTCentral AzureIoTCentralApplications AzureIoTEdge AzureIoTHub
    AzureMaps AzureTimeSeriesDataSet AzureTimeSeriesInsights AzureTimeSeriesInsightsAccessPolicy
    AzureTimeSeriesInsightsEnvironment AzureTimeSeriesInsightsEventSource`,
  Intune: `
    AzureIntune AzureIntuneApple AzureIntuneGoogle AzureIntuneWindows`,
  Management: `
    AppConfiguration AzureArc AzureArcMachine AzureAutomation AzureBackup AzureBlueprints AzureCompliance AzureCostAlert
    AzureCostAnalysis AzureCostBudget AzureCostManagement AzureCostManagementAndBilling AzureGeoRecovery AzureLighthouse
    AzureLogAnalytics AzureManagedApplicationCenter AzureManagedApplications AzureManagementGroups AzureManagementPortal
    AzureMetrics AzureMonitor AzurePolicy AzureRecoveryServiceVault AzureResourceGraphExplorer AzureResourceGroupList
    AzureResourceGroups AzureResourceLinked AzureScheduler AzureSiteRecovery AzureSolutions AzureSubscription AzureTag
    AzureUserPrivacy`,
  Media: `
    AzureMedia AzureMediaFile AzureMediaServices`,
  Migrate: `
    AzureDataBoxEdge AzureMigrate`,
  Mobile: `
    AzureMobileApp AzureMobileEngagement AzureNotificationHub AzureNotificationHubNamespace AzureNotificationHubs`,
  Networking: `
    AzureApplicationGateway AzureAzureDDoSProtection AzureBastion AzureCDNProfile AzureDNS AzureDNSServer AzureExpressRoute
    AzureExpressRouteCircuit AzureExpressRouteDirect AzureFirewall AzureFirewallManager AzureFrontDoor AzureFrontDoorService
    AzureIPAddressSpace AzureIPGroups AzureLoadBalancer AzureNAT AzureNSG AzureNetworkInterface AzurePrivateLink
    AzurePrivateLinkHub AzurePrivateLinkService AzurePublicIPAddress AzurePublicIPAddressClassic AzurePublicIPPrefix
    AzureRouteFilter AzureRouteTable AzureServiceEndpoint AzureServiceEndpointPolicy AzureSubnet AzureTrafficManager
    AzureVPNGateway AzureVirtualNetwork AzureVirtualNetworkPeering AzureVirtualWAN AzureWAFPolicies`,
  Security: `
    AzureAccessControl AzureApplicationSecurityGroup AzureConditionalAccess AzureDefender AzureKeyVault AzureSecurityCenter
    AzureSentinel`,
  Stack: `
    AzureStack AzureStackCapacity AzureStackInfrastructureBackup AzureStackMultiTenancy AzureStackOffer AzureStackPlan
    AzureStackUpdate AzureStackUserSubscription`,
  Storage: `
    AzureBlobStorage AzureDataBox AzureDataLakeStorage AzureDiskStorage AzureDiskStorageClassic AzureFileStorage
    AzureManagedDisks AzureNetAppFiles AzureQueueStorage AzureStorSimple AzureStorage AzureStorageClassic
    AzureStorageContainer`,
  Web: `
    AzureAPIManagement AzureAdvancedTools AzureAppServiceCertificate AzureAppServiceDomain AzureCDN AzureCORS
    AzureContainerSettings AzureDeploymentCredentials AzureLogStream AzureProperties AzureQuota AzureSearch
    AzureSignalRService AzureWebApp`,
};
