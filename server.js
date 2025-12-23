/**
 * 🔱 APEX v38.9.19 - THE UNIVERSAL WHALE STRIKER
 * Strategy: Whale-Triggered Atomic Arbitrage
 * Logic: Decodes Uniswap/Sushiswap logs to find high-impact swaps.
 */

const { ethers, Wallet, WebSocketProvider } = require('ethers');

const CONFIG = {
    CHAIN_ID: 8453,
    TARGET_CONTRACT: "0x83EF5c401fAa5B9674BAfAcFb089b30bAc67C9A0",
    WSS_URL: "wss://base-mainnet.g.alchemy.com/v2/G-WBAMA8JxJMjkc-BCeoK",
    
    // --- WHALE FILTER ---
    // Only trigger if a swap moves more than 10 ETH (~$33,000)
    WHALE_MIN_ETH: ethers.parseEther("10"), 
    
    GAS_LIMIT: 850000n, // Buffer for flash loan + rebalance
    MARGIN_ETH: "0.005", // Target ~$15 profit floor
    WETH: "0x4200000000000000000000000000000000000006",
    USDC: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
};

async function startWhaleStriker() {
    console.log(`\n🔱 APEX UNIVERSAL: WHALE HUNTER MODE`);
    
    const provider = new WebSocketProvider(CONFIG.WSS_URL);
    const signer = new Wallet(process.env.TREASURY_PRIVATE_KEY, provider);

    // 1. DYNAMIC LOAN CALCULATION
    async function getScaledStrikeData() {
        const balanceWei = await provider.getBalance(signer.address);
        const balanceEth = parseFloat(ethers.formatEther(balanceWei));
        const usdValue = balanceEth * 3300; 

        let amount;
        if (usdValue >= 200) amount = ethers.parseEther("100");
        else if (usdValue >= 100) amount = ethers.parseEther("75");
        else if (usdValue >= 75)  amount = ethers.parseEther("50");
        else if (usdValue >= 30)  amount = ethers.parseEther("25");
        else amount = ethers.parseEther("10");

        // Encode the contract call dynamically
        const iface = new ethers.Interface(["function requestTitanLoan(address,uint256,address[])"]);
        return iface.encodeFunctionData("requestTitanLoan", [
            CONFIG.WETH, amount, [CONFIG.WETH, CONFIG.USDC]
        ]);
    }

    // 2. THE WHALE LISTENER
    // Standard Swap Topic (Uniswap V2/V3 & Forks)
    const swapTopic = ethers.id("Swap(address,uint256,uint256,uint256,uint256,address)");

    provider.on({ topics: [swapTopic] }, async (log) => {
        try {
            // Decode log to check for Whale Volume
            // For V2: data is [amount0In, amount1In, amount0Out, amount1Out]
            const decoded = ethers.AbiCoder.defaultAbiCoder().decode(
                ["uint256", "uint256", "uint256", "uint256"], 
                log.data
            );
            
            // Check if any swap leg exceeds the Whale Threshold
            const maxSwap = decoded.reduce((max, val) => val > max ? val : max, 0n);

            if (maxSwap < CONFIG.WHALE_MIN_ETH) return; // Ignore "Fish"

            console.log(`\n🚨 WHALE DETECTED: ${ethers.formatEther(maxSwap)} ETH swap in progress...`);

            const strikeData = await getScaledStrikeData();
            const feeData = await provider.getFeeData();
            const gasPrice = feeData.maxFeePerGas || feeData.gasPrice;
            const gasCost = CONFIG.GAS_LIMIT * gasPrice;

            // 3. SIMULATE (Ask the node if this gap is profitable)
            const simulation = await provider.call({
                to: CONFIG.TARGET_CONTRACT,
                data: strikeData,
                from: signer.address
            });

            const potentialProfit = BigInt(simulation);
            const margin = ethers.parseEther(CONFIG.MARGIN_ETH);
            const aaveFee = (maxSwap * 5n) / 10000n; // 0.05% protocol fee

            // 4. EXECUTE ONLY IF NET PROFITABLE
            if (potentialProfit > (gasCost + margin + aaveFee)) {
                console.log(`💎 PROFITABLE GAP: ${ethers.formatEther(potentialProfit - gasCost)} ETH`);
                
                const tx = await signer.sendTransaction({
                    to: CONFIG.TARGET_CONTRACT,
                    data: strikeData,
                    gasLimit: CONFIG.GAS_LIMIT,
                    maxPriorityFeePerGas: feeData.maxPriorityFeePerGas,
                    maxFeePerGas: feeData.maxFeePerGas,
                    type: 2
                });

                console.log(`🚀 STRIKE BROADCASTED: ${tx.hash}`);
                await tx.wait();
            }
        } catch (e) { /* Gap wasn't large enough */ }
    });

    // Reconnect logic
    provider.websocket.on("close", () => setTimeout(startWhaleStriker, 5000));
}

startWhaleStriker().catch(console.error);
