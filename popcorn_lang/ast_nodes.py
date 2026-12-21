from dataclasses import dataclass, field
from typing import Any, List, Optional, Union
import dataclasses


@dataclass
class ASTNode:
    line: int
    column: int

    def to_dict(self):
        d = {"type": self.__class__.__name__}
        for f in dataclasses.fields(self):
            val = getattr(self, f.name)
            d[f.name] = self._serialize(val)
        return d

    def _serialize(self, val):
        if isinstance(val, ASTNode):
            return val.to_dict()
        elif isinstance(val, list):
            return [self._serialize(v) for v in val]
        elif isinstance(val, dict):
            return {k: self._serialize(v) for k, v in val.items()}
        elif hasattr(val, "__dict__"):
            return {k: self._serialize(v) for k, v in val.__dict__.items()}
        else:
            return val


@dataclass
class Program(ASTNode):
    statements: List[ASTNode]


@dataclass
class Pipeline(ASTNode):
    nodes: List[ASTNode]
    ops: List[str] = field(default_factory=list)
    # 演算子ごとの (行, 列)。`>?>` の表示に使う
    op_positions: List[tuple] = field(default_factory=list)


@dataclass
class ConditionalStatementNode(ASTNode):
    pipeline: Pipeline
    condition: ASTNode


@dataclass
class GroupedPipelineNode(ASTNode):
    pipeline: Pipeline


@dataclass
class BlockNode(ASTNode):
    pipelines: List[ASTNode]


@dataclass
class LiteralNode(ASTNode):
    value: Any


@dataclass
class DictNode(ASTNode):
    keys: List[str]
    values: List[ASTNode]


@dataclass
class VariableNode(ASTNode):
    name: str


@dataclass
class ImplicitVariableNode(ASTNode):
    name: str


@dataclass
class ExpressionNode(ASTNode):
    left: ASTNode
    operator: str
    right: ASTNode


@dataclass
class BlockArgNode(ASTNode):
    """ユーザー関数に `:` のブロックで渡す処理引数（`xs >> MyFilter as x: …`）。"""
    aliases: List[str]
    block: "BlockNode"


@dataclass
class FunctionCallNode(ASTNode):
    name: str
    args: Optional[List[ASTNode]] = None
    block_arg: Optional[BlockArgNode] = None


@dataclass
class ArgumentListNode(ASTNode):
    items: List[ASTNode]


@dataclass
class IndexAccessNode(ASTNode):
    target: ASTNode
    index: ASTNode


@dataclass
class BindNode(ASTNode):
    target: Union[VariableNode, IndexAccessNode]
    type_name: Optional[str] = None


@dataclass
class DestructuringBindNode(ASTNode):
    targets: List[str]


@dataclass
class InterpolatedStringNode(ASTNode):
    parts: List[Union[str, ASTNode]]


@dataclass
class FixedDigitsNode(ASTNode):
    """補間の `{式:桁数}`。`式 >> Fixed(桁数)` と同じ。"""
    expr: ASTNode
    digits: int


@dataclass
class ForkEntryNode(ASTNode):
    label: str
    statement: ASTNode


# Block Nodes
@dataclass
class Branch(ASTNode):
    condition: Optional[ASTNode]  # None for else
    block: BlockNode
    mode: str = "predicate"  # predicate or else


@dataclass
class CheckBlock(ASTNode):
    branches: List[Branch]
    alias: Optional[str] = None
    alias_names: List[str] = field(default_factory=list)


@dataclass
class StreamBlockNode(ASTNode):
    stream_type: str
    var_names: List[str]
    block: BlockNode
    init_expr: Optional[ASTNode] = None
    labeled_entries: Optional[List[ForkEntryNode]] = None


@dataclass
class LoopBlock(ASTNode):
    block: BlockNode
    alias: Optional[str] = None
    alias_names: List[str] = field(default_factory=list)


@dataclass
class TryCatchBlock(ASTNode):
    try_block: BlockNode
    catch_block: BlockNode
    try_alias_names: List[str] = field(default_factory=list)
    catch_alias_names: List[str] = field(default_factory=list)


@dataclass
class BreakNode(ASTNode):
    pass


# Function Definition
@dataclass
class ParamDef:
    type_name: str
    name: str
    default: Optional[Any] = None   # 省略したときの値（`0 >> digits`）。処理引数なら式
    rest: bool = False              # `[rest]`: 残りの値をまとめた List


@dataclass
class FunctionDefNode(ASTNode):
    name: str
    params: List[ParamDef]
    block: BlockNode


@dataclass
class UseNode(ASTNode):
    """`"lib/math.pop" >> Use.` / `"lib/math.pop" >> Use(Square, Cube).`"""
    path: str
    names: Optional[List[str]] = None


@dataclass
class ReturnNode(ASTNode):
    pass


@dataclass
class UnaryOpNode(ASTNode):
    operator: str
    right: ASTNode
